# CampusForge Teams — Social Sign-in Setup

CampusForge creates new accounts only through server-side OAuth sign-in with Google, GitHub, or Discord. The API requires the provider to confirm that the account email is verified before it creates a CampusForge user. Any valid email domain is accepted when that provider confirms it is verified; Gmail is not required. Existing email/password accounts can still sign in, but password-only registration is disabled. Provider client secrets stay on the Rust API server; they must never be placed in frontend environment variables or committed to Git.

## 1. Configure the local environment

Copy the root .env.example to server/.env (or create a root .env used by the server) and fill in:

- DATABASE_URL
- JWT_SECRET (at least 32 random characters)
- FRONTEND_ORIGIN (for local Vite: http://localhost:5173)
- OAUTH_REDIRECT_BASE_URL (for local Axum: http://localhost:5000)
- GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET
- GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET
- DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET

The client starts OAuth at /api/auth/{provider}/start. For local Vite development, leave VITE_API_BASE_URL blank in client/.env; Vite proxies API traffic to localhost:5000. If the frontend and API are hosted on different origins, set VITE_API_BASE_URL to the public HTTPS API origin and set FRONTEND_ORIGIN to the frontend origin. The API callback URLs for local development are:

- Google: http://localhost:5000/api/auth/google/callback
- GitHub: http://localhost:5000/api/auth/github/callback
- Discord: http://localhost:5000/api/auth/discord/callback

Register each exact callback URL in that provider's developer console. For production, use the public HTTPS API host in OAUTH_REDIRECT_BASE_URL and register its exact callback URL.

## 2. Google

Create an OAuth 2.0 Client ID with application type Web application in Google Cloud Console. Add the exact callback URL under Authorized redirect URIs. Configure the OAuth consent screen and authorized domains before opening the app to public users. Google sign-in requests only openid, email, and profile; the API requires Google's email_verified result.

### Google 403 `org_internal` — required audience fix

If Google displays **“Access blocked … only be used within its organisation”** with **`Error 403: org_internal`**, Google is rejecting the account before it returns to the CampusForge API. This is not a bad password, a CampusForge account lookup failure, or a redirect-URI error. Google's [403 error guidance](https://support.google.com/accounts/answer/16668185) and [OAuth app-state overview](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview) define this as an OAuth project restricted to accounts in a specific Google Cloud organization.

CampusForge is intended to support personal Google accounts and users from different organizations. Therefore the Google OAuth project used by the deployed API must use the **External** audience, not **Internal**.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select the exact project that owns the OAuth client ID stored in the Render API's `GOOGLE_CLIENT_ID`. Changing a different project will not fix the client CampusForge is actually using.
2. Open **Google Auth Platform → Audience**.
3. Under **User type**, select **External** and save. Do not leave the app set to Internal; Internal is only for accounts in the project's parent Google Workspace organization.
4. Keep the app in **Testing** while validating. CampusForge currently requests only Google's basic identity scopes: `openid`, `email`, and `profile`. Google's current OAuth app-state guidance says an External app in Testing that requests only those basic identity scopes can be used by Google accounts without adding each one to the Test users allowlist. If you later add sensitive or restricted scopes, follow Google's updated test-user and verification requirements before requesting them.
5. Under **Google Auth Platform → Clients**, open the same **Web application** client and verify that its Authorized redirect URI contains this exact API callback:

   `https://campusforge-api-test.onrender.com/api/auth/google/callback`

   Scheme, hostname, path, and trailing slash must match exactly. This is the API callback, not the frontend login URL.
6. In the Render service **campusforge-api-test**, confirm the non-secret URL settings are:
   - `OAUTH_REDIRECT_BASE_URL=https://campusforge-api-test.onrender.com`
   - `FRONTEND_REDIRECT_ORIGIN=https://campusforge-preview.onrender.com`
   - `FRONTEND_ORIGIN=https://campusforge-preview.onrender.com`

   Keep `GOOGLE_CLIENT_SECRET` only in the Render API's protected environment. Never add it to a `VITE_*` variable, the frontend, GitHub, or chat.
7. Retry from `https://campusforge-preview.onrender.com/login` in a private browser window, select the Google account that should be allowed, and complete the authorization. Verify the browser returns to CampusForge and receives its HttpOnly session cookie.

If **External** is unavailable or locked by organization policy, ask the Google Cloud organization administrator to permit an External OAuth audience, or create a separate standard Google Cloud project where External apps are allowed. Create a new Web application OAuth client in that project, register the exact callback above, then update `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` together in the Render API's protected environment. Do not paste either secret into the frontend.

CampusForge's Google authorization request does not set Google's `hd` parameter or enforce a Gmail/domain allowlist. The source requests only `openid email profile` and validates that Google returns a verified email. The `org_internal` restriction is controlled by the Google Cloud project's audience.

### Why email/password can also say “Invalid email or password”

- New self-service users are created through verified Google, GitHub, or Discord sign-in. Their database `password_hash` is initially `NULL`, so the email/password endpoint intentionally returns the same generic `Invalid email or password` response used for unknown accounts and incorrect passwords.
- Return to the same identity provider originally used to create the account. CampusForge does not automatically link an existing account to a new provider merely because the email address matches.
- Existing legacy accounts that already have a password hash can continue using email/password.
- A provider-created account can set a CampusForge password through **Forgot password** only when the API's transactional email delivery is configured and the user can receive the reset link. Password reset remains single-use and expires after 30 minutes.

## 3. GitHub

Create an OAuth App in GitHub Developer Settings. Set its Authorization callback URL to the exact API callback. CampusForge requests read:user and user:email; the API selects a primary verified email, or another verified email if no primary verified email is available.

## 4. Discord

Create an application in the Discord Developer Portal and configure the OAuth2 redirect URL to the exact API callback. CampusForge requests only identify and email and requires Discord to return a verified email.

## 5. Account behavior and security

- New self-service accounts can be created only by completing Google, GitHub, or Discord OAuth with a provider-verified email address. `POST /api/auth/register` is retained for compatibility but always returns `403 Forbidden`.
- The API records `users.email_verified_at` when a verified provider identity creates the account. Existing provider accounts are backfilled from their OAuth account creation timestamp.
- Migration 0009 adds database-level guards: inserts with a password hash are rejected, and a new passwordless user cannot commit without an OAuth identity row in the same transaction. This also blocks password registrations from an older API instance during a rolling deployment; older OAuth-capable binaries are covered by a database trigger that fills the verification timestamp.
- Existing email/password accounts can continue to sign in, but they are not automatically linked to a provider, even when the verified email matches. Users must sign in through the existing account method first.
- New provider-only accounts have a NULL password hash; email/password login remains available for existing password accounts.
- OAuth state is a high-entropy random value. Only its SHA-256 hash is stored, and it is deleted when used or allowed to expire after ten minutes.
- Provider access tokens are used only to fetch the user's verified identity and are not saved.
- The API issues the same 24-hour CampusForge session JWT for email/password and OAuth sign-in, but sends it only in an HttpOnly `campusforge_session` cookie. The token is not returned in the JSON body or placed in the redirect URL.
- The merged Track A release adds a random session ID in the JWT `jti` claim and stores only that ID, user ID, and expiry in PostgreSQL. Protected requests require an active row; logout revokes it. WebSocket connections re-check the session during their heartbeat. JWTs issued before migration 0015 lack a `jti` and must be replaced by signing in again.
- The browser includes cookies on API requests. The API permits credentialed CORS only for the configured `FRONTEND_ORIGIN` and checks the Origin on state-changing cookie-authenticated requests.
- HTTPS deployments set the session cookie as `Secure; SameSite=None` for separately hosted frontend/API origins; local HTTP development uses `SameSite=Lax`.
- WebSocket upgrades authenticate from the HttpOnly session cookie; the frontend never sends the JWT in a WebSocket message.
- The client removes any old `campusforge-auth-token` localStorage entry on startup. Existing users on the new build must sign in once again to establish a cookie session.
- Do not commit provider secrets. Store them in your local server environment and the eventual hosting provider's encrypted environment variables.
- Before making the website public, configure HTTPS, exact callback URLs, the Google consent screen, a privacy policy, and terms of service.

## 6. Test checklist

1. Try `POST /api/auth/register`; confirm it rejects password-only account creation with `403 Forbidden`.
2. Create a new account with each configured provider using a previously unseen email; confirm the account is created only after the provider reports the email as verified.
3. Sign out and sign in again with each provider.
4. Attempt sign-in with a second provider whose verified email belongs to an existing CampusForge user; confirm automatic linking is rejected and the user is instructed to sign in through the existing method.
5. Try a provider account with no verified email; confirm sign-in is rejected.
6. Replay an OAuth callback state value; confirm it is rejected.
7. Start OAuth in one browser and attempt to complete the callback in a different browser; confirm the browser-bound HttpOnly cookie check rejects it.
8. Confirm a successful first sign-in creates a default workspace when the workspace endpoint is opened.
9. Confirm missing provider secrets show a friendly message instead of a raw API error.
10. Apply migration 0009 and attempt a direct insert with a non-NULL password hash; confirm PostgreSQL rejects it.
11. Attempt a passwordless user insert without an `oauth_accounts` row; confirm transaction commit fails.
12. Create a passwordless user and its OAuth identity in the same transaction without supplying `email_verified_at`; confirm the database trigger sets the timestamp and commit succeeds.
13. With migration 0015 applied, sign in and confirm a corresponding `auth_sessions` row is created; call logout and confirm the row is marked revoked and later protected API requests reject the old cookie/JWT.
14. Keep a WebSocket open, revoke its session from another request, and confirm the socket closes on the next 30-second session heartbeat.
15. Confirm session cleanup removes expired/revoked records only after the seven-day retention buffer.

## 7. Deployment order and rollback

The historical PR #20 then PR #21 release order has already been completed in GitHub: PR #20 merged the SQLx rollback-compatible migration runner, and PR #21 merged verified-provider sign-up plus the remaining non-AI roadmap implementation. PR #19 was not merged separately because its verified sign-up change was included in PR #21.

The merged source contains migrations through 0018. Direct Neon checks on 28 November 2026 confirm production `campusforge_app` is at migration 0017 and the isolated preview `campusforge_release_preview` is at migration 0018. Migrations 0015–0017 are applied on both databases; 0018 adds one-time password-reset tokens and is preview-only. The production API is not provisioned yet. Apply migration 0018 to production only through the protected one-off migration process after verifying a recoverable backup, and before deploying a production API build that exposes password-reset endpoints.

For a future controlled release:
1. Confirm the currently deployed API version and database migration history.
2. Preserve SQLx rollback compatibility; do not roll back to a pre-PR #20 binary after migration 0009 has been applied.
3. Migration 0015 is already applied on production and preview. For the next production API rollout, apply migration 0018 only with the protected one-off migration credential, after backup verification and before deploying password-reset handlers.
4. Expect a one-time re-authentication for sessions issued before migration 0015, because old JWTs do not contain a server-recorded `jti`.
5. Verify all three OAuth callbacks, existing password login, direct registration rejection, database account-insert guards, session revocation, WebSocket disconnect, private file scanning/storage, and two-user rollout behavior before opening sign-up to the public.

The integrated preview services auto-deploy changes from `main`. The separate production Blueprint in `render.production.yaml` is registered with auto-sync disabled and currently has no resources. Its first plan requires Render billing information for the paid Rust API and private ClamAV scanner. Review production costs and required secrets before approving a sync; the preview must never be treated as production.

See [Database Migration Release Order](DATABASE_MIGRATION_RELEASE_ORDER.md) for the compatibility rationale and expand/contract policy.
 
## Account-linking safety

OAuth state is bound to a short-lived, HttpOnly, SameSite=Lax cookie scoped to the API authentication routes. A callback without the matching browser cookie is rejected. Existing local accounts are not automatically linked to a new provider merely because the provider reports a verified email; sign in through the existing account method first. Provider linking through authenticated account settings is not implemented yet.
