use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use chrono::{Duration, Utc};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};
use validator::Validate;
use sha2::{Digest, Sha256};
use std::net::IpAddr;

use crate::state::AppState;

#[derive(Debug, Deserialize, Validate)]
struct LoginRequest {
    #[validate(email)]
    email: String,
    #[validate(length(min = 1, max = 128))]
    password: String,
}

#[derive(Debug, Deserialize, Validate)]
struct PasswordResetRequest {
    #[validate(email, length(max = 254))]
    email: String,
}

#[derive(Debug, Deserialize, Validate)]
struct PasswordResetConfirmRequest {
    #[validate(length(min = 65, max = 80))]
    token: String,
    #[validate(length(min = 12, max = 128))]
    password: String,
}

#[derive(Debug, FromRow)]
struct PasswordResetToken {
    user_id: uuid::Uuid,
    expires_at: chrono::DateTime<Utc>,
    used_at: Option<chrono::DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
struct PasswordResetMessage {
    message: &'static str,
}

#[derive(Debug, Serialize)]
pub(crate) struct UserResponse {
    pub(crate) id: uuid::Uuid,
    pub(crate) email: String,
    pub(crate) full_name: String,
    pub(crate) avatar_url: Option<String>,
    pub(crate) created_at: chrono::DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub(crate) struct AuthResponse {
    pub(crate) expires_in: i64,
    pub(crate) user: UserResponse,
}

#[derive(Debug, Serialize)]
pub struct ApiError {
    error: &'static str,
}

#[derive(Debug, FromRow)]
struct UserWithPassword {
    id: uuid::Uuid,
    email: String,
    full_name: String,
    avatar_url: Option<String>,
    password_hash: Option<String>,
    created_at: chrono::DateTime<Utc>,
}

#[derive(Debug, Serialize, Deserialize)]
struct Claims {
    sub: String,
    email: String,
    exp: usize,
    iat: usize,
    #[serde(default)]
    jti: String,
}

const SESSION_COOKIE_NAME: &str = "campusforge_session";

/// Read the HttpOnly session cookie from a request. The JWT is never exposed to browser JavaScript.
pub(crate) fn session_token_from_headers(headers: &HeaderMap) -> Option<String> {
    let cookies = headers.get(header::COOKIE)?.to_str().ok()?;
    cookies.split(';').find_map(|cookie| {
        let (name, value) = cookie.trim().split_once('=')?;
        (name == SESSION_COOKIE_NAME && !value.is_empty()).then(|| value.to_owned())
    })
}

/// Compare an Origin header with one of the configured exact frontend origins.
/// Paths, credentials, queries and fragments are never accepted as origins.
fn origin_matches_configured(expected_origins: &str, request_origin: &str) -> bool {
    let Ok(request_url) = url::Url::parse(request_origin) else {
        return false;
    };
    if !matches!(request_url.scheme(), "http" | "https")
        || request_url.host_str().is_none()
        || !request_url.username().is_empty()
        || request_url.password().is_some()
        || !matches!(request_url.path(), "" | "/")
        || request_url.query().is_some()
        || request_url.fragment().is_some()
    {
        return false;
    }
    let request_origin = request_url.origin().ascii_serialization();
    expected_origins.split(',')
        .map(str::trim)
        .filter_map(|entry| url::Url::parse(entry).ok())
        .any(|expected| {
            matches!(expected.scheme(), "http" | "https")
                && expected.host_str().is_some()
                && expected.username().is_empty()
                && expected.password().is_none()
                && matches!(expected.path(), "" | "/")
                && expected.query().is_none()
                && expected.fragment().is_none()
                && expected.origin().ascii_serialization() == request_origin
        })
}

/// Require unsafe cookie-authenticated requests to originate from a configured
/// exact frontend origin. Multiple comma-separated origins are supported.
pub(crate) fn frontend_origin_matches(headers: &HeaderMap) -> bool {
    let expected = std::env::var("FRONTEND_ORIGIN")
        .unwrap_or_else(|_| "http://localhost:5173".to_owned());
    headers.get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|origin| origin_matches_configured(&expected, origin))
}

fn cookie_security_attributes_for(secure: bool) -> &'static str {
    if secure { "; Secure; SameSite=None" } else { "; SameSite=Lax" }
}

fn secure_cookie_required(
    production: bool,
    cookie_secure_override: Option<&str>,
    frontend_origin: &str,
) -> bool {
    if production {
        return true;
    }
    match cookie_secure_override.map(str::trim) {
        Some(value) if value.eq_ignore_ascii_case("true") => true,
        Some(value) if value.eq_ignore_ascii_case("false") => false,
        _ => frontend_origin.starts_with("https://"),
    }
}

fn cookie_security_attributes() -> &'static str {
    let production = std::env::var("CAMPUSFORGE_ENV")
        .is_ok_and(|value| value.eq_ignore_ascii_case("production"));
    let override_value = std::env::var("COOKIE_SECURE").ok();
    let frontend_origin = std::env::var("FRONTEND_ORIGIN")
        .unwrap_or_else(|_| "http://localhost:5173".to_owned());
    cookie_security_attributes_for(secure_cookie_required(
        production,
        override_value.as_deref(),
        &frontend_origin,
    ))
}

pub(crate) fn session_cookie_header(token: &str, expires_in: i64) -> Result<HeaderValue, StatusCode> {
    let cookie = format!(
        "{SESSION_COOKIE_NAME}={token}; Path=/; HttpOnly; Max-Age={}{attributes}",
        expires_in.max(0),
        attributes = cookie_security_attributes()
    );
    HeaderValue::from_str(&cookie).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

pub(crate) fn clear_session_cookie_header() -> HeaderValue {
    let cookie = format!(
        "{SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT{}",
        cookie_security_attributes()
    );
    HeaderValue::from_str(&cookie).unwrap_or_else(|_| HeaderValue::from_static(
        "campusforge_session=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax"
    ))
}

/// User identity extracted from a verified bearer token or HttpOnly session cookie.
pub struct AuthUser(pub uuid::Uuid);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = (StatusCode, Json<ApiError>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let bearer = parts.headers.get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Bearer "));
        let (token, from_cookie) = match bearer {
            Some(token) => (token.to_owned(), false),
            None => (
                session_token_from_headers(&parts.headers).ok_or((
                    StatusCode::UNAUTHORIZED,
                    Json(ApiError { error: "Authentication is required" }),
                ))?,
                true,
            ),
        };

        let is_safe_method = matches!(parts.method.as_str(), "GET" | "HEAD" | "OPTIONS");
        if from_cookie && !is_safe_method && !frontend_origin_matches(&parts.headers) {
            return Err((
                StatusCode::FORBIDDEN,
                Json(ApiError { error: "The request origin is not allowed" }),
            ));
        }

        let (user_id, _, session_id) =
            verify_session_token(&token, &state.jwt_secret).map_err(|_| {
                (
                    StatusCode::UNAUTHORIZED,
                    Json(ApiError {
                        error: "Your session is invalid or has expired",
                    }),
                )
            })?;

        let active: bool = sqlx::query_scalar(
            "SELECT EXISTS(
                SELECT 1 FROM auth_sessions
                 WHERE id=$1 AND user_id=$2
                   AND revoked_at IS NULL AND expires_at > NOW()
            )",
        )
        .bind(session_id)
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .map_err(|error| {
            tracing::error!(%error, "Could not validate authentication session");
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(ApiError {
                    error: "Authentication is temporarily unavailable",
                }),
            )
        })?;

        if !active {
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(ApiError {
                    error: "Your session is invalid or has expired",
                }),
            ));
        }

        Ok(Self(user_id))
    }
}

/// Board viewers may read board resources but cannot make changes.
/// Explicit board membership is required for ordinary members; workspace owners and admins retain workspace-wide access.
fn logout_request_allowed(
    has_cookie: bool,
    has_bearer: bool,
    valid_bearer: bool,
    trusted_origin: bool,
) -> bool {
    if has_cookie || !has_bearer {
        trusted_origin
    } else {
        valid_bearer
    }
}

pub(crate) fn board_role_allows(role: Option<&str>, write: bool) -> bool {
    match (role, write) {
        (Some("admin" | "member" | "viewer"), false) => true,
        (Some("admin" | "member"), true) => true,
        _ => false,
    }
}

/// Return the caller's role on a board in the selected workspace.
/// Ordinary members require explicit board membership; workspace owners and admins are elevated to board admin.
pub(crate) async fn board_role(
    pool: &PgPool,
    user_id: uuid::Uuid,
    workspace_id: uuid::Uuid,
    board_id: uuid::Uuid,
) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT CASE WHEN wm.role IN ('owner','admin') THEN 'admin' ELSE bm.role END
         FROM boards b
         JOIN workspace_members wm ON wm.workspace_id=b.workspace_id AND wm.user_id=$1
         LEFT JOIN board_members bm ON bm.board_id=b.id AND bm.user_id=wm.user_id
         WHERE b.workspace_id=$2 AND b.id=$3
           AND (wm.role IN ('owner','admin') OR bm.user_id IS NOT NULL)",
    )
    .bind(user_id)
    .bind(workspace_id)
    .bind(board_id)
    .fetch_optional(pool)
    .await
}

/// Authenticated user scoped to one explicitly selected workspace.
/// Requests without a workspace header are accepted only when the account has
/// exactly one workspace membership.
pub struct WorkspaceUser(pub uuid::Uuid, pub uuid::Uuid);

impl FromRequestParts<AppState> for WorkspaceUser {
    type Rejection = (StatusCode, Json<ApiError>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let AuthUser(user_id) = AuthUser::from_request_parts(parts, state).await?;
        let requested_workspace = parts.headers.get("x-workspace-id")
            .map(|value| value.to_str().map_err(|_| {
                (StatusCode::BAD_REQUEST, Json(ApiError {
                    error: "Workspace selection is invalid",
                }))
            }))
            .transpose()?
            .map(|value| uuid::Uuid::parse_str(value).map_err(|_| {
                (StatusCode::BAD_REQUEST, Json(ApiError {
                    error: "Workspace selection is invalid",
                }))
            }))
            .transpose()?;

        let workspace_id = match requested_workspace {
            Some(workspace_id) => workspace_id,
            None => {
                let memberships = sqlx::query_scalar::<_, uuid::Uuid>(
                    "SELECT workspace_id FROM workspace_members
                     WHERE user_id=$1 ORDER BY joined_at DESC LIMIT 2",
                )
                .bind(user_id)
                .fetch_all(&state.db)
                .await
                .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, Json(ApiError {
                    error: "Could not resolve the selected workspace",
                })))?;
                match memberships.as_slice() {
                    [workspace_id] => *workspace_id,
                    [] => return Err((StatusCode::NOT_FOUND, Json(ApiError {
                        error: "Workspace not found",
                    }))),
                    _ => return Err((StatusCode::BAD_REQUEST, Json(ApiError {
                        error: "Select a workspace before continuing",
                    }))),
                }
            }
        };

        let is_member: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM workspace_members
             WHERE user_id=$1 AND workspace_id=$2)",
        )
        .bind(user_id)
        .bind(workspace_id)
        .fetch_one(&state.db)
        .await
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, Json(ApiError {
            error: "Could not verify workspace membership",
        })))?;

        if !is_member {
            return Err((StatusCode::FORBIDDEN, Json(ApiError {
                error: "You are not a member of the selected workspace",
            })));
        }

        Ok(Self(user_id, workspace_id))
    }
}

/// Decode a signed JWT. Tokens without a session identifier remain decodable for
/// diagnostics, but are rejected by verify_session_token after revocation is enabled.
fn decode_claims(token: &str, secret: &str) -> Result<Claims, StatusCode> {
    decode::<Claims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    )
    .map(|decoded| decoded.claims)
    .map_err(|_| StatusCode::UNAUTHORIZED)
}

/// Verify a bearer JWT and return the authenticated user ID and expiry.
pub fn verify_token(token: &str, secret: &str) -> Result<(uuid::Uuid, usize), StatusCode> {
    let claims = decode_claims(token, secret)?;
    let user_id = uuid::Uuid::parse_str(&claims.sub).map_err(|_| StatusCode::UNAUTHORIZED)?;
    Ok((user_id, claims.exp))
}

/// Verify a JWT and require its JTI to be a valid server-recorded session ID.
pub(crate) fn verify_session_token(
    token: &str,
    secret: &str,
) -> Result<(uuid::Uuid, usize, uuid::Uuid), StatusCode> {
    let claims = decode_claims(token, secret)?;
    let user_id = uuid::Uuid::parse_str(&claims.sub).map_err(|_| StatusCode::UNAUTHORIZED)?;
    let session_id = uuid::Uuid::parse_str(&claims.jti).map_err(|_| StatusCode::UNAUTHORIZED)?;
    Ok((user_id, claims.exp, session_id))
}

/// Persist only the non-secret session ID and lifecycle metadata, never the JWT.
pub(crate) async fn persist_session(
    db: &PgPool,
    user_id: uuid::Uuid,
    session_id: uuid::Uuid,
    expires_at: usize,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO auth_sessions (id, user_id, expires_at)
         VALUES ($1, $2, to_timestamp($3::bigint::double precision))",
    )
    .bind(session_id)
    .bind(user_id)
    .bind(expires_at as i64)
    .execute(db)
    .await?;
    Ok(())
}

pub(crate) async fn run_session_cleanup(state: crate::state::AppState) {
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        let _maintenance_guard = state.maintenance_jobs.lock().await;
        if let Err(error) = sqlx::query(
            "DELETE FROM auth_sessions
             WHERE expires_at < NOW() - INTERVAL '7 days'
                OR revoked_at < NOW() - INTERVAL '7 days'",
        )
        .execute(&state.db)
        .await
        {
            tracing::warn!(%error, "Could not clean expired authentication sessions");
        }
        if let Err(error) = sqlx::query(
            "DELETE FROM password_reset_tokens
             WHERE expires_at < NOW() - INTERVAL '1 day'
                OR used_at < NOW() - INTERVAL '1 day'",
        )
        .execute(&state.db)
        .await
        {
            tracing::warn!(%error, "Could not clean expired password reset tokens");
        }
    }
}

pub(crate) fn issue_token(
    user_id: uuid::Uuid,
    email: &str,
    secret: &str,
) -> Result<(String, i64, uuid::Uuid, usize), StatusCode> {
    let now = Utc::now();
    let expires_in = Duration::hours(24).num_seconds();
    let expires_at = (now + Duration::seconds(expires_in)).timestamp() as usize;
    let session_id = uuid::Uuid::new_v4();
    let claims = Claims {
        sub: user_id.to_string(),
        email: email.to_owned(),
        iat: now.timestamp() as usize,
        exp: expires_at,
        jti: session_id.to_string(),
    };

    let token = encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    Ok((token, expires_in, session_id, expires_at))
}


fn rate_limit_digest(scope: &str, value: &str) -> String {
    let digest = Sha256::digest(format!("{scope}:{value}").as_bytes());
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Resolve the visitor IP from Cloudflare's edge-to-origin header.
///
/// Render routes public web traffic through Cloudflare. Do not use the leftmost
/// X-Forwarded-For or X-Real-IP value for security limits: those headers can
/// contain caller-controlled values. CF-Connecting-IP is a single IP value
/// added by Cloudflare before the request reaches the Render origin.
fn client_ip(headers: &HeaderMap) -> String {
    headers
        .get("cf-connecting-ip")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.trim().parse::<IpAddr>().ok())
        .map(|address| address.to_string())
        .unwrap_or_else(|| "unknown".to_owned())
}

fn rate_limited() -> (StatusCode, Json<ApiError>) {
    (StatusCode::TOO_MANY_REQUESTS, Json(ApiError { error: "Too many sign-in attempts. Please wait before trying again." }))
}

fn invalid_request() -> (StatusCode, Json<ApiError>) {
    (
        StatusCode::BAD_REQUEST,
        Json(ApiError {
            error: "Please provide valid account details",
        }),
    )
}

async fn register() -> (StatusCode, Json<ApiError>) {
    (
        StatusCode::FORBIDDEN,
        Json(ApiError {
            error: "New accounts must sign up with Google, GitHub, or Discord using a verified email address",
        }),
    )
}

async fn login(
    axum::extract::State(state): axum::extract::State<AppState>,
    headers: HeaderMap,
    Json(request): Json<LoginRequest>,
) -> Result<Response, (StatusCode, Json<ApiError>)> {
    request.validate().map_err(|_| invalid_request())?;

    let email = request.email.trim().to_lowercase();
    let ip_key = rate_limit_digest("login-ip", &client_ip(&headers));
    let email_key = rate_limit_digest("login-email", &email);
    let ip_allowed = state.check_rate_limit(&ip_key, 30, 900).await.map_err(|error| {
        tracing::error!(%error, "Could not enforce login IP rate limit");
        (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Sign-in is temporarily unavailable" }))
    })?;
    let email_allowed = state.check_rate_limit(&email_key, 10, 900).await.map_err(|error| {
        tracing::error!(%error, "Could not enforce login account rate limit");
        (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Sign-in is temporarily unavailable" }))
    })?;
    if !ip_allowed || !email_allowed { return Err(rate_limited()); }

    let user = sqlx::query_as::<_, UserWithPassword>(
        "SELECT id, email, full_name, avatar_url, password_hash, created_at
         FROM users WHERE email = $1",
    )
    .bind(email)
    .fetch_optional(&state.db)
    .await
    .map_err(|error| {
        tracing::error!(%error, "Account lookup failed");
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiError {
                error: "Unable to sign in",
            }),
        )
    })?;

    let Some(user) = user else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(ApiError {
                error: "Invalid email or password",
            }),
        ));
    };

    let Some(password_hash) = user.password_hash.as_deref() else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(ApiError {
                error: "Invalid email or password",
            }),
        ));
    };

    let parsed_hash = PasswordHash::new(password_hash).map_err(|_| {
        tracing::error!(user_id = %user.id, "Stored password hash is invalid");
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiError {
                error: "Unable to sign in",
            }),
        )
    })?;

    if Argon2::default()
        .verify_password(request.password.as_bytes(), &parsed_hash)
        .is_err()
    {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(ApiError {
                error: "Invalid email or password",
            }),
        ));
    }

    let (token, expires_in, session_id, expires_at) =
        issue_token(user.id, &user.email, &state.jwt_secret).map_err(|status| {
            (
                status,
                Json(ApiError {
                    error: "Unable to create session",
                }),
            )
        })?;
    persist_session(&state.db, user.id, session_id, expires_at)
        .await
        .map_err(|error| {
            tracing::error!(%error, "Could not persist authentication session");
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(ApiError {
                    error: "Sign-in is temporarily unavailable",
                }),
            )
        })?;

    let cookie = session_cookie_header(&token, expires_in).map_err(|status| {
        (status, Json(ApiError { error: "Unable to create session" }))
    })?;
    let mut response = Json(AuthResponse {
        expires_in,
        user: UserResponse {
            id: user.id,
            email: user.email,
            full_name: user.full_name,
            avatar_url: user.avatar_url,
            created_at: user.created_at,
        },
    }).into_response();
    response.headers_mut().append(header::SET_COOKIE, cookie);
    Ok(response)
}

fn session_or_bearer_token_from_headers(headers: &HeaderMap) -> Option<(String, bool)> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .map(|token| (token.to_owned(), false))
        .or_else(|| session_token_from_headers(headers).map(|token| (token, true)))
}

async fn logout(
    axum::extract::State(state): axum::extract::State<AppState>,
    headers: HeaderMap,
) -> Result<Response, StatusCode> {
    let bearer_token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "));
    let cookie_token = session_token_from_headers(&headers);

    // A request may carry two distinct sessions. Revoke both before clearing the
    // cookie; a bad bearer must never suppress revocation of a valid cookie.
    let valid_bearer = bearer_token
        .and_then(|token| verify_session_token(token, &state.jwt_secret).ok())
        .is_some();
    if !logout_request_allowed(
        cookie_token.is_some(),
        bearer_token.is_some(),
        valid_bearer,
        frontend_origin_matches(&headers),
    ) {
        return Err(if cookie_token.is_some() || bearer_token.is_none() {
            StatusCode::FORBIDDEN
        } else {
            StatusCode::UNAUTHORIZED
        });
    }

    let mut tokens = Vec::new();
    if let Some(token) = bearer_token { tokens.push(token.to_owned()); }
    if let Some(token) = cookie_token {
        if !tokens.iter().any(|existing| existing == &token) {
            tokens.push(token);
        }
    }

    for token in tokens {
        if let Ok((user_id, _, session_id)) = verify_session_token(&token, &state.jwt_secret) {
            sqlx::query(
                "UPDATE auth_sessions
                    SET revoked_at = COALESCE(revoked_at, NOW())
                  WHERE id=$1 AND user_id=$2",
            )
            .bind(session_id)
            .bind(user_id)
            .execute(&state.db)
            .await
            .map_err(|error| {
                tracing::error!(%error, "Could not revoke authentication session");
                StatusCode::SERVICE_UNAVAILABLE
            })?;
        }
    }

    let mut response = StatusCode::NO_CONTENT.into_response();
    response.headers_mut().append(header::SET_COOKIE, clear_session_cookie_header());
    Ok(response)
}


fn reset_token_hash(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

fn digest_hex(digest: &[u8]) -> String {
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Build a reset link from a configured frontend origin only. Never trust a
/// return URL supplied by the caller, and require HTTPS in production.
fn password_reset_url(token: &str) -> Result<String, StatusCode> {
    let origin = std::env::var("FRONTEND_REDIRECT_ORIGIN")
        .ok()
        .or_else(|| {
            std::env::var("FRONTEND_ORIGIN").ok().and_then(|value| {
                value.split(',').next().map(|entry| entry.trim().to_owned())
            })
        })
        .filter(|value| !value.is_empty())
        .ok_or(StatusCode::SERVICE_UNAVAILABLE)?;

    let mut url = url::Url::parse(origin.trim_end_matches('/'))
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let production = std::env::var("CAMPUSFORGE_ENV")
        .is_ok_and(|value| value.eq_ignore_ascii_case("production"));
    if url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !matches!(url.path(), "" | "/")
        || (production && url.scheme() != "https")
        || !matches!(url.scheme(), "http" | "https")
    {
        return Err(StatusCode::SERVICE_UNAVAILABLE);
    }

    url.set_path("/reset-password");
    url.set_query(None);
    url.set_fragment(None);
    url.query_pairs_mut().append_pair("token", token);
    Ok(url.to_string())
}

async fn request_password_reset(
    axum::extract::State(state): axum::extract::State<AppState>,
    headers: HeaderMap,
    Json(request): Json<PasswordResetRequest>,
) -> Result<(StatusCode, Json<PasswordResetMessage>), (StatusCode, Json<ApiError>)> {
    request.validate().map_err(|_| invalid_request())?;

    // Fail closed when email is not configured instead of pretending that a
    // reset email was sent. This check is global and does not reveal whether
    // the submitted address belongs to an account.
    if !crate::notifications::email_delivery_available() {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(ApiError { error: "Password recovery email is not configured" }),
        ));
    }

    let email = request.email.trim().to_lowercase();
    let ip_key = rate_limit_digest("password-reset-ip", &client_ip(&headers));
    let email_key = rate_limit_digest("password-reset-email", &email);
    let ip_allowed = state.check_rate_limit(&ip_key, 20, 900).await.map_err(|error| {
        tracing::error!(%error, "Could not enforce password reset IP rate limit");
        (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
    })?;
    let email_allowed = state.check_rate_limit(&email_key, 3, 900).await.map_err(|error| {
        tracing::error!(%error, "Could not enforce password reset account rate limit");
        (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
    })?;
    if !ip_allowed || !email_allowed {
        return Err((
            StatusCode::TOO_MANY_REQUESTS,
            Json(ApiError { error: "Too many password reset requests. Please wait before trying again." }),
        ));
    }

    let account = sqlx::query_as::<_, (uuid::Uuid, String)>(
        "SELECT id, email FROM users WHERE lower(email)=$1",
    )
    .bind(&email)
    .fetch_optional(&state.db)
    .await
    .map_err(|error| {
        tracing::error!(%error, "Password reset account lookup failed");
        (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
    })?;

    if let Some((user_id, account_email)) = account {
        let token = format!("{}.{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
        let token_hash = reset_token_hash(&token);
        let reset_url = password_reset_url(&token).map_err(|status| {
            (status, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
        })?;

        let mut transaction = state.db.begin().await.map_err(|error| {
            tracing::error!(%error, "Could not begin password reset request");
            (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
        })?;
        sqlx::query(
            "UPDATE password_reset_tokens
                SET used_at=COALESCE(used_at,NOW())
              WHERE user_id=$1 AND used_at IS NULL",
        )
        .bind(user_id)
        .execute(&mut *transaction)
        .await
        .map_err(|error| {
            tracing::error!(%error, "Could not invalidate older password reset tokens");
            (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
        })?;
        sqlx::query(
            "INSERT INTO password_reset_tokens(user_id,token_hash,expires_at)
             VALUES($1,$2,NOW()+INTERVAL '30 minutes')",
        )
        .bind(user_id)
        .bind(&token_hash)
        .execute(&mut *transaction)
        .await
        .map_err(|error| {
            tracing::error!(%error, "Could not create password reset token");
            (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
        })?;
        transaction.commit().await.map_err(|error| {
            tracing::error!(%error, "Could not commit password reset token");
            (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
        })?;

        let idempotency_key = format!("campusforge-password-reset-{}", digest_hex(&token_hash));
        let email_body = format!(
            "We received a request to reset your CampusForge Teams password.\n\nUse this one-time link within 30 minutes:\n{reset_url}\n\nIf you did not request this change, you can ignore this email. Your password will not change until the link is used."
        );
        if let Err(error) = crate::notifications::send_security_email(
            &account_email,
            "Reset your CampusForge Teams password",
            &email_body,
            &idempotency_key,
        ).await {
            tracing::warn!(%error, user_id=%user_id, "Could not deliver password reset email");
            if let Err(cleanup_error) = sqlx::query(
                "DELETE FROM password_reset_tokens WHERE token_hash=$1 AND used_at IS NULL",
            )
            .bind(&token_hash)
            .execute(&state.db)
            .await {
                tracing::error!(%cleanup_error, user_id=%user_id, "Could not remove undelivered password reset token");
            }
            return Err((
                StatusCode::SERVICE_UNAVAILABLE,
                Json(ApiError { error: "Password recovery email could not be delivered" }),
            ));
        }
    }

    // The same response is returned for existing and unknown addresses.
    Ok((
        StatusCode::ACCEPTED,
        Json(PasswordResetMessage {
            message: "If an account exists for that address, password reset instructions have been sent.",
        }),
    ))
}

async fn confirm_password_reset(
    axum::extract::State(state): axum::extract::State<AppState>,
    headers: HeaderMap,
    Json(request): Json<PasswordResetConfirmRequest>,
) -> Result<Json<PasswordResetMessage>, (StatusCode, Json<ApiError>)> {
    request.validate().map_err(|_| invalid_request())?;
    let ip_key = rate_limit_digest("password-reset-confirm-ip", &client_ip(&headers));
    let ip_allowed = state.check_rate_limit(&ip_key, 20, 900).await.map_err(|error| {
        tracing::error!(%error, "Could not enforce password reset confirmation rate limit");
        (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
    })?;
    if !ip_allowed {
        return Err((
            StatusCode::TOO_MANY_REQUESTS,
            Json(ApiError { error: "Too many password reset attempts. Please wait before trying again." }),
        ));
    }
    let token_hash = reset_token_hash(request.token.trim());

    let mut transaction = state.db.begin().await.map_err(|error| {
        tracing::error!(%error, "Could not begin password reset confirmation");
        (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
    })?;
    let reset = sqlx::query_as::<_, PasswordResetToken>(
        "SELECT user_id,expires_at,used_at
           FROM password_reset_tokens
          WHERE token_hash=$1
          FOR UPDATE",
    )
    .bind(&token_hash)
    .fetch_optional(&mut *transaction)
    .await
    .map_err(|error| {
        tracing::error!(%error, "Could not look up password reset token");
        (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
    })?;

    let Some(reset) = reset else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(ApiError { error: "This password reset link is invalid or expired" }),
        ));
    };
    if reset.used_at.is_some() || reset.expires_at <= Utc::now() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(ApiError { error: "This password reset link is invalid or expired" }),
        ));
    }

    let salt = SaltString::encode_b64(uuid::Uuid::new_v4().as_bytes()).map_err(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(ApiError { error: "Could not secure the new password" }))
    })?;
    let password_hash = Argon2::default()
        .hash_password(request.password.as_bytes(), &salt)
        .map_err(|_| {
            (StatusCode::INTERNAL_SERVER_ERROR, Json(ApiError { error: "Could not secure the new password" }))
        })?
        .to_string();

    sqlx::query("UPDATE users SET password_hash=$2 WHERE id=$1")
        .bind(reset.user_id)
        .bind(password_hash)
        .execute(&mut *transaction)
        .await
        .map_err(|error| {
            tracing::error!(%error, user_id=%reset.user_id, "Could not update password hash");
            (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
        })?;
    sqlx::query(
        "UPDATE password_reset_tokens
            SET used_at=COALESCE(used_at,NOW())
          WHERE user_id=$1 AND used_at IS NULL",
    )
    .bind(reset.user_id)
    .execute(&mut *transaction)
    .await
    .map_err(|error| {
        tracing::error!(%error, "Could not consume password reset tokens");
        (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
    })?;
    sqlx::query(
        "UPDATE auth_sessions
            SET revoked_at=COALESCE(revoked_at,NOW())
          WHERE user_id=$1 AND revoked_at IS NULL",
    )
    .bind(reset.user_id)
    .execute(&mut *transaction)
    .await
    .map_err(|error| {
        tracing::error!(%error, "Could not revoke sessions after password reset");
        (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
    })?;

    transaction.commit().await.map_err(|error| {
        tracing::error!(%error, "Could not commit password reset");
        (StatusCode::SERVICE_UNAVAILABLE, Json(ApiError { error: "Password recovery is temporarily unavailable" }))
    })?;

    Ok(Json(PasswordResetMessage {
        message: "Your password has been reset. Sign in again with your new password.",
    }))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/register", post(register))
        .route("/login", post(login))
        .route("/logout", post(logout))
        .route("/password-reset/request", post(request_password_reset))
        .route("/password-reset/confirm", post(confirm_password_reset))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rate_limit_ip_uses_cloudflare_header_not_spoofable_forwarded_headers() {
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-forwarded-for",
            HeaderValue::from_static("203.0.113.99, 198.51.100.7"),
        );
        headers.insert(
            "x-real-ip",
            HeaderValue::from_static("203.0.113.99"),
        );

        // The untrusted proxy headers must not influence security rate limits.
        assert_eq!(client_ip(&headers), "unknown");

        headers.insert(
            "cf-connecting-ip",
            HeaderValue::from_static("198.51.100.42"),
        );
        assert_eq!(client_ip(&headers), "198.51.100.42");

        // A malformed proxy value must not silently fall back to spoofable XFF.
        headers.insert(
            "cf-connecting-ip",
            HeaderValue::from_static("not-an-ip"),
        );
        assert_eq!(client_ip(&headers), "unknown");
    }

    #[test]
    fn cookie_security_attributes_preserve_secure_defaults() {
        assert_eq!(cookie_security_attributes_for(true), "; Secure; SameSite=None");
        assert_eq!(cookie_security_attributes_for(false), "; SameSite=Lax");
        assert!(secure_cookie_required(true, Some("false"), "http://localhost:5173"));
        assert!(secure_cookie_required(false, Some("true"), "http://localhost:5173"));
        assert!(!secure_cookie_required(false, Some("false"), "https://app.example.com"));
        assert!(secure_cookie_required(false, None, "https://app.example.com"));
    }

    #[test]
    fn frontend_origin_matching_supports_multiple_exact_origins() {
        let configured = "https://app.example.com/, https://preview.example.com";
        assert!(origin_matches_configured(configured, "https://app.example.com"));
        assert!(origin_matches_configured(configured, "https://preview.example.com"));
        assert!(!origin_matches_configured(configured, "https://attacker.example.com"));
        assert!(!origin_matches_configured(configured, "https://app.example.com.evil.test"));
        assert!(!origin_matches_configured(configured, "https://app.example.com/path"));
        assert!(!origin_matches_configured(configured, "null"));
    }

    #[test]
    fn password_reset_token_hash_is_fixed_length_and_one_way() {
        let token = "0123456789abcdef0123456789abcdef.abcdef0123456789abcdef0123456789";
        let digest = reset_token_hash(token);
        assert_eq!(digest.len(), 32);
        assert_ne!(digest, token.as_bytes());
        assert_eq!(digest, reset_token_hash(token));
        assert_ne!(digest, reset_token_hash("a different reset token"));
    }

    #[tokio::test]
    async fn board_role_lookup_uses_real_workspace_and_board_memberships() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("Skipping board role integration test: DATABASE_URL is not configured");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url).await
            .expect("test PostgreSQL service should accept connections");
        sqlx::migrate!("./migrations")
            .run(&pool)
            .await
            .expect("board-role integration test schema should be migrated");
        let user_id = uuid::Uuid::new_v4();
        let workspace_id = uuid::Uuid::new_v4();
        let board_id = uuid::Uuid::new_v4();
        let email = format!("{}@example.test", uuid::Uuid::new_v4());
        let provider_user_id = format!("board-role-{}", uuid::Uuid::new_v4());

        let mut tx = pool.begin().await.expect("fixture transaction should start");
        sqlx::query(
            "INSERT INTO users(id,email,password_hash,full_name)
             VALUES($1,$2,NULL,'Board Role Test User')",
        ).bind(user_id).bind(&email).execute(&mut *tx).await
            .expect("OAuth fixture user should be inserted");
        sqlx::query(
            "INSERT INTO oauth_accounts(provider,provider_user_id,user_id,email)
             VALUES('google',$1,$2,$3)",
        ).bind(provider_user_id).bind(user_id).bind(&email).execute(&mut *tx).await
            .expect("verified provider identity should be attached");
        sqlx::query("INSERT INTO workspaces(id,name,owner_id) VALUES($1,'Board Role Test',$2)")
            .bind(workspace_id).bind(user_id).execute(&mut *tx).await
            .expect("workspace fixture should be inserted");
        sqlx::query("INSERT INTO workspace_members(workspace_id,user_id,role) VALUES($1,$2,'owner')")
            .bind(workspace_id).bind(user_id).execute(&mut *tx).await
            .expect("workspace owner membership should be inserted");
        sqlx::query("INSERT INTO boards(id,workspace_id,name,created_by) VALUES($1,$2,'Role Test',$3)")
            .bind(board_id).bind(workspace_id).bind(user_id).execute(&mut *tx).await
            .expect("board fixture should be inserted");
        sqlx::query("INSERT INTO board_members(board_id,user_id,role) VALUES($1,$2,'admin')")
            .bind(board_id).bind(user_id).execute(&mut *tx).await
            .expect("board administrator membership should be inserted");
        tx.commit().await.expect("board role fixture should commit");

        assert_eq!(board_role(&pool,user_id,workspace_id,board_id).await.unwrap().as_deref(),Some("admin"));
        sqlx::query("UPDATE board_members SET role='viewer' WHERE board_id=$1 AND user_id=$2")
            .bind(board_id).bind(user_id).execute(&pool).await
            .expect("board role should be changeable");
        sqlx::query("UPDATE workspace_members SET role='member' WHERE workspace_id=$1 AND user_id=$2")
            .bind(workspace_id).bind(user_id).execute(&pool).await
            .expect("workspace role should be demoted for board-viewer assertion");
        let role = board_role(&pool,user_id,workspace_id,board_id).await.unwrap();
        assert_eq!(role.as_deref(),Some("viewer"));
        assert!(board_role_allows(role.as_deref(),false));
        assert!(!board_role_allows(role.as_deref(),true));

        sqlx::query("UPDATE workspace_members SET role='owner' WHERE workspace_id=$1 AND user_id=$2")
            .bind(workspace_id).bind(user_id).execute(&pool).await
            .expect("workspace owner role should restore elevated access");
        let owner_role = board_role(&pool,user_id,workspace_id,board_id).await.unwrap();
        assert_eq!(owner_role.as_deref(),Some("admin"));
        assert!(board_role_allows(owner_role.as_deref(),true));

        sqlx::query("DELETE FROM workspaces WHERE id=$1").bind(workspace_id).execute(&pool).await
            .expect("workspace fixture should be removed");
        sqlx::query("DELETE FROM users WHERE id=$1").bind(user_id).execute(&pool).await
            .expect("OAuth fixture user should be removed");
        pool.close().await;
    }

    #[test]
    fn cookie_logout_requires_trusted_origin_even_with_a_bearer() {
        assert!(!logout_request_allowed(true, true, true, false));
        assert!(!logout_request_allowed(true, true, false, false));
        assert!(logout_request_allowed(true, true, true, true));
        assert!(logout_request_allowed(true, false, false, true));
        assert!(logout_request_allowed(false, true, true, false));
        assert!(!logout_request_allowed(false, true, false, true));
        assert!(logout_request_allowed(false, false, false, true));
        assert!(!logout_request_allowed(false, false, false, false));
    }

    #[test]
    fn board_roles_allow_viewers_to_read_but_not_write() {
        assert!(board_role_allows(Some("viewer"), false));
        assert!(!board_role_allows(Some("viewer"), true));
        assert!(board_role_allows(Some("member"), false));
        assert!(board_role_allows(Some("member"), true));
        assert!(board_role_allows(Some("admin"), false));
        assert!(board_role_allows(Some("admin"), true));
        assert!(!board_role_allows(None, false));
        assert!(!board_role_allows(None, true));
        assert!(!board_role_allows(Some("unknown"), false));
    }

    #[test]
    fn logout_resolves_bearer_tokens_and_cookie_sessions() {
        let mut bearer_headers = HeaderMap::new();
        bearer_headers.insert(header::AUTHORIZATION, HeaderValue::from_static("Bearer bearer-token"));
        bearer_headers.insert(header::COOKIE, HeaderValue::from_static("campusforge_session=cookie-token"));
        assert_eq!(
            session_or_bearer_token_from_headers(&bearer_headers),
            Some(("bearer-token".to_owned(), false))
        );

        let mut cookie_headers = HeaderMap::new();
        cookie_headers.insert(header::COOKIE, HeaderValue::from_static("campusforge_session=cookie-token"));
        assert_eq!(
            session_or_bearer_token_from_headers(&cookie_headers),
            Some(("cookie-token".to_owned(), true))
        );
    }

    #[test]
    fn issued_hs256_token_verifies_user_and_expiration() {
        let user_id = uuid::Uuid::new_v4();
        let secret = "test-only-secret-with-more-than-32-characters";
        let (token, lifetime, session_id, token_expires_at) =
            issue_token(user_id, "student@example.edu", secret).unwrap();

        let (verified_user, expires_at) = verify_token(&token, secret).unwrap();
        let (session_user, session_expiry, verified_session_id) =
            verify_session_token(&token, secret).unwrap();

        assert_eq!(verified_user, user_id);
        assert_eq!(session_user, user_id);
        assert_eq!(verified_session_id, session_id);
        assert_eq!(session_expiry, token_expires_at);
        assert!(lifetime > 0);
        assert!(expires_at > Utc::now().timestamp() as usize);
    }

    #[test]
    fn token_with_a_modified_signature_is_rejected() {
        let user_id = uuid::Uuid::new_v4();
        let secret = "test-only-secret-with-more-than-32-characters";
        let (mut token, _, _, _) = issue_token(user_id, "student@example.edu", secret).unwrap();

        let signature_start = token.rfind('.').unwrap() + 1;
        let first_signature_byte = token.as_bytes()[signature_start];
        let replacement = if first_signature_byte == b'a' { 'b' } else { 'a' };
        token.replace_range(signature_start..signature_start + 1, &replacement.to_string());

        assert_eq!(verify_token(&token, secret), Err(StatusCode::UNAUTHORIZED));
    }

    #[test]
    fn session_cookie_is_http_only_and_scoped_to_the_application() {
        let cookie = session_cookie_header("header.payload.signature", 3600)
            .unwrap()
            .to_str()
            .unwrap()
            .to_owned();

        assert!(cookie.contains("HttpOnly"));
        assert!(cookie.contains("Path=/"));
        assert!(cookie.contains("Max-Age=3600"));
        assert!(!cookie.contains("campusforge-auth-token"));
    }

    #[test]
    fn session_cookie_parser_reads_only_the_session_cookie() {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::COOKIE,
            HeaderValue::from_static("theme=dark; campusforge_session=header.payload.signature; other=value"),
        );

        assert_eq!(
            session_token_from_headers(&headers).as_deref(),
            Some("header.payload.signature")
        );
    }

    #[test]
    fn token_signed_with_a_different_secret_is_rejected() {
        let user_id = uuid::Uuid::new_v4();
        let (token, _, _, _) = issue_token(
            user_id,
            "student@example.edu",
            "original-test-secret-with-more-than-32-chars",
        )
        .unwrap();

        assert_eq!(
            verify_token(&token, "different-test-secret-with-more-than-32-chars"),
            Err(StatusCode::UNAUTHORIZED)
        );
    }
}
