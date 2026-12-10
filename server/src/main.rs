mod api;
mod advanced_tasks;
mod ai;
mod ai_proposals;
mod collaboration;
mod auth;
mod db;
mod invitations;
mod lists;
mod oauth;
mod notifications;
mod realtime;
mod roadmap;
mod state;
mod storage;

use axum::{
    extract::State,
    http::{header, HeaderName, HeaderValue, Method, StatusCode},
    routing::get,
    Json, Router,
};
use serde::Serialize;
use std::net::SocketAddr;
use tokio::net::TcpListener;
use tower_http::{cors::CorsLayer, trace::TraceLayer};

use crate::state::AppState;

fn safe_request_path(uri: &axum::http::Uri) -> &str {
    // OAuth callbacks carry one-time authorization codes and state in the query.
    // Never place query strings into HTTP trace spans or application logs.
    uri.path()
}

/// Add baseline browser security headers to API responses, including CORS preflight
/// responses. File-preview handlers may add a more restrictive content policy.
fn apply_security_headers(headers: &mut axum::http::HeaderMap) {
    headers.insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        HeaderName::from_static("x-frame-options"),
        HeaderValue::from_static("DENY"),
    );
    headers.insert(
        HeaderName::from_static("referrer-policy"),
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    headers.insert(
        HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static("camera=(), microphone=(), geolocation=()"),
    );
    headers.insert(
        HeaderName::from_static("strict-transport-security"),
        HeaderValue::from_static("max-age=31536000; includeSubDomains"),
    );
    headers.insert(
        HeaderName::from_static("content-security-policy"),
        HeaderValue::from_static("default-src 'none'; base-uri 'none'; frame-ancestors 'none'"),
    );
}

async fn security_headers(
    request: axum::http::Request<axum::body::Body>,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let mut response = next.run(request).await;
    apply_security_headers(response.headers_mut());
    response
}

fn parse_frontend_origins(raw: &str, require_https: bool) -> Result<Vec<HeaderValue>, Box<dyn std::error::Error>> {
    let mut origins = Vec::new();

    for entry in raw.split(',').map(str::trim).filter(|entry| !entry.is_empty()) {
        if entry == "*" {
            return Err("FRONTEND_ORIGIN cannot use '*' when credentialed CORS is enabled".into());
        }

        let parsed = url::Url::parse(entry)?;
        if !matches!(parsed.scheme(), "http" | "https")
            || (require_https && parsed.scheme() != "https")
            || parsed.host_str().is_none()
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.query().is_some()
            || parsed.fragment().is_some()
            || !matches!(parsed.path(), "" | "/")
        {
            return Err(format!("FRONTEND_ORIGIN entry must be a plain HTTP(S) origin: {entry}").into());
        }

        let serialized = parsed.origin().ascii_serialization();
        if serialized == "null" {
            return Err("FRONTEND_ORIGIN contains an opaque origin".into());
        }
        let header_value = serialized.parse::<HeaderValue>()?;
        if !origins.contains(&header_value) {
            origins.push(header_value);
        }
    }

    if origins.is_empty() {
        return Err("FRONTEND_ORIGIN must contain at least one valid HTTP(S) origin".into());
    }
    Ok(origins)
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    service: &'static str,
    database: &'static str,
}

#[derive(Serialize)]
struct ErrorResponse {
    error: &'static str,
}

async fn health(
    State(state): State<AppState>,
) -> Result<Json<HealthResponse>, (StatusCode, Json<ErrorResponse>)> {
    if let Err(error) = sqlx::query("SELECT 1").execute(&state.db).await {
        tracing::error!(%error, "Database health check failed");
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(ErrorResponse {
                error: "Database unavailable",
            }),
        ));
    }

    Ok(Json(HealthResponse {
        status: "ok",
        service: "campusforge-api",
        database: "connected",
    }))
}

fn should_run_migrations(configured: Option<&str>, production_mode: bool) -> Result<bool, &'static str> {
    match configured.map(str::trim).map(str::to_ascii_lowercase).as_deref() {
        Some("true" | "1" | "yes") => Ok(true),
        Some("false" | "0" | "no") => Ok(false),
        Some(_) => Err("CAMPUSFORGE_AUTO_MIGRATE must be true or false"),
        None => Ok(!production_mode),
    }
}

/// Validate the session-signing key before accepting traffic. Production requires
/// exactly 32 random bytes encoded as 64 hexadecimal characters, so the sample
/// development placeholder can never become a live signing key.
fn validate_jwt_secret(secret: &str, production_mode: bool) -> Result<(), &'static str> {
    let value = secret.trim();
    if value != secret || value.len() < 32 {
        return Err("JWT_SECRET must be at least 32 non-whitespace characters");
    }

    let normalized = value.to_ascii_lowercase();
    let placeholder_markers = [
        "replace_this",
        "changeme",
        "change-me",
        "change_me",
        "your_secret",
        "your-secret",
        "placeholder",
        "example",
        "test-secret",
        "development-secret",
        "default-secret",
    ];
    if placeholder_markers.iter().any(|marker| normalized.contains(marker)) {
        return Err("JWT_SECRET contains a known placeholder; generate a unique random secret");
    }

    if production_mode {
        if value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err("Production JWT_SECRET must be 64 hexadecimal characters from 32 random bytes");
        }
        let decoded = value.as_bytes().chunks_exact(2)
            .map(|pair| {
                let high = (pair[0] as char).to_digit(16).ok_or(
                    "Production JWT_SECRET must be valid hexadecimal"
                )?;
                let low = (pair[1] as char).to_digit(16).ok_or(
                    "Production JWT_SECRET must be valid hexadecimal"
                )?;
                Ok(((high << 4) | low) as u8)
            })
            .collect::<Result<Vec<_>, &'static str>>()?;
        let distinct_bytes = decoded.iter().copied()
            .collect::<std::collections::HashSet<_>>()
            .len();
        if distinct_bytes < 12 {
            return Err("Production JWT_SECRET does not look sufficiently random");
        }
    }

    Ok(())
}

fn validate_database_tls(database_url: &str, production_mode: bool) -> Result<(), &'static str> {
    if !production_mode {
        return Ok(());
    }

    let parsed = url::Url::parse(database_url)
        .map_err(|_| "DATABASE_URL must be a valid PostgreSQL URL")?;
    if !matches!(parsed.scheme(), "postgres" | "postgresql") || parsed.host_str().is_none() {
        return Err("Production DATABASE_URL must be a PostgreSQL URL with a verified hostname");
    }

    let mut ssl_modes = Vec::new();
    for (key, value) in parsed.query_pairs() {
        if key.eq_ignore_ascii_case("sslmode") || key.eq_ignore_ascii_case("ssl-mode") {
            // Require SQLx's canonical PostgreSQL URL key. Reject aliases and case
            // variants instead of allowing an unrecognized key to fall back to Prefer.
            if key != "sslmode" {
                return Err("Production DATABASE_URL must use the canonical lowercase sslmode parameter");
            }
            ssl_modes.push(value.into_owned());
        }
    }
    if ssl_modes.len() != 1 || !ssl_modes[0].eq_ignore_ascii_case("verify-full") {
        return Err("Production DATABASE_URL must set exactly one sslmode=verify-full parameter");
    }
    if std::env::var("PGSSLMODE")
        .is_ok_and(|mode| !mode.eq_ignore_ascii_case("verify-full"))
    {
        return Err("PGSSLMODE must not weaken production PostgreSQL TLS verification");
    }
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();

    // Explicit production mode fails closed unless durable private storage and
    // mandatory malware scanning are configured. Keep previews/local development usable.
    if std::env::var("CAMPUSFORGE_ENV").is_ok_and(|value| value.eq_ignore_ascii_case("production")) {
        let storage_mode = std::env::var("CAMPUSFORGE_STORAGE_MODE").unwrap_or_default();
        let require_remote = std::env::var("CAMPUSFORGE_REQUIRE_REMOTE_STORAGE")
            .is_ok_and(|value| matches!(value.trim().to_ascii_lowercase().as_str(), "true" | "1" | "yes"));
        let require_scan = std::env::var("CAMPUSFORGE_REQUIRE_MALWARE_SCAN")
            .is_ok_and(|value| value.eq_ignore_ascii_case("true"));
        let scanner_configured = std::env::var("CAMPUSFORGE_CLAMAV_ADDR")
            .ok().is_some_and(|value| !value.trim().is_empty());
        if storage_mode != "s3" || !require_remote || !require_scan || !scanner_configured {
            return Err("Production startup blocked: configure S3 storage, CAMPUSFORGE_REQUIRE_REMOTE_STORAGE=true, CAMPUSFORGE_REQUIRE_MALWARE_SCAN=true, and CAMPUSFORGE_CLAMAV_ADDR before setting CAMPUSFORGE_ENV=production".into());
        }
    }

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let database_url = std::env::var("DATABASE_URL")
        .map_err(|_| "DATABASE_URL must be set before starting CampusForge API")?;
    let production_mode = std::env::var("CAMPUSFORGE_ENV")
        .is_ok_and(|value| value.eq_ignore_ascii_case("production"));
    validate_database_tls(&database_url, production_mode)?;
    let jwt_secret = std::env::var("JWT_SECRET")
        .map_err(|_| "JWT_SECRET must be set before starting CampusForge API")?;
    validate_jwt_secret(&jwt_secret, production_mode)?;

    // Comma-separated exact origins allow isolated preview domains without
    // weakening credentialed CORS to a wildcard.
    let frontend_origin = std::env::var("FRONTEND_ORIGIN")
        .unwrap_or_else(|_| "http://localhost:5173".to_string());
    let allowed_frontend_origins = parse_frontend_origins(&frontend_origin, production_mode)?;

    // Log only non-secret database identity fields so the live target can be verified
    // without ever exposing DATABASE_URL or its credentials.
    let database_host = url::Url::parse(&database_url)
        .ok()
        .and_then(|value| value.host_str().map(str::to_owned))
        .unwrap_or_else(|| "unparsed-database-url".to_string());
    // Keep DDL out of the long-running API process when a least-privilege runtime role is used.
    // In production, migrations are a separate release operation unless explicitly overridden.
    let auto_migrate = should_run_migrations(
        std::env::var("CAMPUSFORGE_AUTO_MIGRATE").ok().as_deref(),
        production_mode,
    )?;
    let pool = if auto_migrate {
        tracing::warn!("Automatic SQLx migrations are enabled for this API process");
        db::connect_and_migrate(&database_url).await?
    } else {
        tracing::info!("Automatic SQLx migrations disabled; connecting with runtime database privileges");
        db::connect(&database_url).await?
    };
    let database_identity = db::identify(&pool).await?;
    tracing::info!(
        database_host = %database_host,
        database_name = %database_identity.database_name,
        database_user = %database_identity.database_user,
        server_address = ?database_identity.server_address,
        server_port = ?database_identity.server_port,
        server_version = %database_identity.server_version,
        "Verified active PostgreSQL connection target"
    );

    if production_mode {
        collaboration::verify_clamav_from_env()
            .await
            .map_err(|error| format!("Production startup blocked: ClamAV health probe failed: {error}"))?;
        tracing::info!("Private ClamAV service passed its startup PING/PONG probe");
    }

    let storage = storage::StorageService::from_env().await?;
    if storage.verify_remote().await.map_err(|error| {
        std::io::Error::new(std::io::ErrorKind::Other, error)
    })? {
        tracing::info!("S3-compatible object storage PUT/GET/DELETE verification passed");
    }
    let realtime_listener_database_url = db::session_affine_database_url(&database_url)?;
    let workspace_event_db = db::connect_session_affine(&realtime_listener_database_url).await?;
    if realtime_listener_database_url != database_url {
        tracing::info!("Using the direct Neon endpoint for PostgreSQL LISTEN/NOTIFY");
    }
    tracing::info!("Dedicated direct PostgreSQL pool ready for workspace event publishing");

    let state = AppState::new_with_notification_db(pool, workspace_event_db, jwt_secret, storage);
    let rate_limit_state = state.clone();
    tokio::spawn(async move { state::run_rate_limit_cleanup(rate_limit_state).await; });
    let session_cleanup_state = state.clone();
    tokio::spawn(async move { auth::run_session_cleanup(session_cleanup_state).await; });
    let background_state = state.clone();
    tokio::spawn(async move {
        advanced_tasks::run_background_jobs(background_state).await;
    });
    let email_state = state.clone();
    tokio::spawn(async move {
        notifications::run_email_worker(email_state).await;
    });
    let file_cleanup_state = state.clone();
    tokio::spawn(async move {
        collaboration::run_file_cleanup(file_cleanup_state).await;
    });
    let roadmap_state = state.clone();
    tokio::spawn(async move {
        roadmap::run_roadmap_jobs(roadmap_state).await;
    });
    let realtime_state = state.clone();
    tokio::spawn(async move {
        state::run_postgres_workspace_listener(
            realtime_state,
            realtime_listener_database_url,
        ).await;
    });
    let cors = CorsLayer::new()
        .allow_origin(allowed_frontend_origins)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_credentials(true)
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            HeaderName::from_static("x-workspace-id"),
        ]);

    let api_router = Router::new()
        .merge(ai::router())
        .merge(ai_proposals::router())
        .merge(api::router())
        .merge(lists::router())
        .merge(advanced_tasks::router())
        .merge(collaboration::router())
        .merge(roadmap::router());
    let auth_router = auth::router().merge(oauth::router());

    let app = Router::new()
        .route("/health", get(health))
        .route("/api/health", get(health))
        .nest("/api/auth", auth_router)
        .nest("/api/invitations", invitations::router())
        .nest("/api", api_router)
        .nest("/ws", realtime::router())
        .with_state(state)
        .layer(cors)
        // This layer wraps CORS so preflight and normal API responses receive
        // the same security headers.
        .layer(axum::middleware::from_fn(security_headers))
        .layer(TraceLayer::new_for_http().make_span_with(
            |request: &axum::http::Request<axum::body::Body>| {
                tracing::info_span!(
                    "http_request",
                    method = %request.method(),
                    path = %safe_request_path(request.uri()),
                    version = ?request.version()
                )
            },
        ));

    let port = std::env::var("PORT")
        .unwrap_or_else(|_| "5000".to_string())
        .parse::<u16>()?;

    let address = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = TcpListener::bind(address).await?;

    tracing::info!("CampusForge API listening on {address}");

    axum::serve(listener, app).await?;

    Ok(())
}


#[cfg(test)]
mod security_header_tests {
    use super::apply_security_headers;
    use axum::http::HeaderMap;

    #[test]
    fn api_responses_receive_baseline_security_headers() {
        let mut headers = HeaderMap::new();
        apply_security_headers(&mut headers);

        assert_eq!(headers["x-content-type-options"], "nosniff");
        assert_eq!(headers["x-frame-options"], "DENY");
        assert_eq!(headers["referrer-policy"], "strict-origin-when-cross-origin");
        assert_eq!(
            headers["permissions-policy"],
            "camera=(), microphone=(), geolocation=()"
        );
        assert_eq!(
            headers["strict-transport-security"],
            "max-age=31536000; includeSubDomains"
        );
        assert_eq!(
            headers["content-security-policy"],
            "default-src 'none'; base-uri 'none'; frame-ancestors 'none'"
        );
    }
}

#[cfg(test)]
mod cors_origin_tests {
    use super::parse_frontend_origins;

    #[test]
    fn accepts_multiple_exact_origins_and_deduplicates() {
        let origins = parse_frontend_origins(
            "https://app.example.com, https://preview.example.com/, https://app.example.com",
            true,
        ).expect("valid origins");
        assert_eq!(origins.len(), 2);
        assert_eq!(origins[0].to_str().unwrap(), "https://app.example.com");
        assert_eq!(origins[1].to_str().unwrap(), "https://preview.example.com");
    }

    #[test]
    fn rejects_wildcard_for_credentialed_cors() {
        assert!(parse_frontend_origins("*", false).is_err());
    }

    #[test]
    fn rejects_paths_and_non_http_schemes() {
        assert!(parse_frontend_origins("https://example.com/dashboard", false).is_err());
        assert!(parse_frontend_origins("javascript:alert(1)", false).is_err());
        assert!(parse_frontend_origins("http://example.com", true).is_err());
    }

    #[test]
    fn rejects_an_empty_origin_list() {
        assert!(parse_frontend_origins(" , , ", false).is_err());
    }
}

#[cfg(test)]
mod migration_configuration_tests {
    use super::should_run_migrations;

    #[test]
    fn production_defaults_to_manual_migrations() {
        assert!(!should_run_migrations(None, true).unwrap());
    }

    #[test]
    fn non_production_keeps_local_auto_migrations_by_default() {
        assert!(should_run_migrations(None, false).unwrap());
    }

    #[test]
    fn explicit_configuration_overrides_default() {
        assert!(should_run_migrations(Some(" true "), true).unwrap());
        assert!(!should_run_migrations(Some("false"), false).unwrap());
    }

    #[test]
    fn invalid_configuration_fails_closed() {
        assert!(should_run_migrations(Some("sometimes"), true).is_err());
    }
}


#[cfg(test)]
mod database_tls_configuration_tests {
    use super::validate_database_tls;

    const HOSTED_URL: &str =
        "postgresql://runtime:secret@ep-example-pooler.us-east-1.aws.neon.tech/campusforge_app";

    #[test]
    fn production_requires_full_certificate_and_hostname_verification() {
        assert!(validate_database_tls(
            &format!("{HOSTED_URL}?sslmode=verify-full&channel_binding=require"),
            true
        ).is_ok());
    }

    #[test]
    fn production_rejects_encrypted_but_unverified_connections() {
        assert!(validate_database_tls(
            &format!("{HOSTED_URL}?sslmode=require"),
            true
        ).is_err());
    }

    #[test]
    fn production_rejects_missing_or_duplicate_ssl_mode() {
        assert!(validate_database_tls(HOSTED_URL, true).is_err());
        assert!(validate_database_tls(
            &format!("{HOSTED_URL}?sslmode=verify-full&sslmode=require"),
            true
        ).is_err());
        assert!(validate_database_tls(
            &format!("{HOSTED_URL}?sslmode=verify-full&ssl-mode=disable"),
            true
        ).is_err());
    }

    #[test]
    fn production_rejects_noncanonical_ssl_parameter_spelling() {
        assert!(validate_database_tls(
            &format!("{HOSTED_URL}?SSLMODE=verify-full"),
            true
        ).is_err());
        assert!(validate_database_tls(
            &format!("{HOSTED_URL}?ssl-mode=verify-full"),
            true
        ).is_err());
    }

    #[test]
    fn development_can_use_local_database_settings() {
        assert!(validate_database_tls("postgres://localhost/campusforge_dev", false).is_ok());
    }
}


#[cfg(test)]
mod jwt_secret_configuration_tests {
    use super::validate_jwt_secret;

    const STRONG_PRODUCTION_SECRET: &str =
        "0123456789abcdeffedcba98765432100123456789abcdeffedcba9876543210";

    #[test]
    fn local_development_rejects_sample_and_common_placeholder_secrets() {
        assert!(validate_jwt_secret(
            "replace_this_with_a_long_random_secret_at_least_32_chars",
            false
        ).is_err());
        assert!(validate_jwt_secret("change-me-change-me-change-me-change-me", false).is_err());
    }

    #[test]
    fn production_requires_a_32_byte_hex_key_with_randomness() {
        assert!(validate_jwt_secret(STRONG_PRODUCTION_SECRET, true).is_ok());
        assert!(validate_jwt_secret(&"a".repeat(64), true).is_err());
        assert!(validate_jwt_secret(&"0".repeat(64), true).is_err());
        assert!(validate_jwt_secret(&"a".repeat(63), true).is_err());
        assert!(validate_jwt_secret(&"g".repeat(64), true).is_err());
    }

    #[test]
    fn production_rejects_the_development_placeholder_even_if_long() {
        let placeholder = format!("replace_this_{}", STRONG_PRODUCTION_SECRET);
        assert!(validate_jwt_secret(&placeholder, true).is_err());
    }

    #[test]
    fn all_modes_reject_short_or_whitespace_padded_keys() {
        assert!(validate_jwt_secret("too-short", false).is_err());
        assert!(validate_jwt_secret("  0123456789abcdef0123456789abcdef", false).is_err());
    }

    #[test]
    fn non_production_accepts_a_non_placeholder_development_key() {
        assert!(validate_jwt_secret(
            "local-development-key-with-enough-length-123456",
            false
        ).is_ok());
    }
}


#[cfg(test)]
mod request_logging_tests {
    use super::safe_request_path;

    #[test]
    fn request_trace_path_excludes_oauth_codes_and_state_query_values() {
        let uri = axum::http::Uri::from_static(
            "/api/auth/google/callback?code=one-time-secret-code&state=browser-bound-state",
        );
        let path = safe_request_path(&uri);
        assert_eq!(path, "/api/auth/google/callback");
        assert!(!path.contains("one-time-secret-code"));
        assert!(!path.contains("browser-bound-state"));
    }
}
