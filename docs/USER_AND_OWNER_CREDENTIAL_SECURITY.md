# CampusForge Teams — User and Owner Credential Security

**Scope:** Track A user authentication, workspace-owner/admin privileges, password/session material, and backend signing/provider/storage/database keys.

**Current source posture:** the API uses server-side authentication and database-backed workspace roles. Production infrastructure is still gated; this document does not claim that production credentials have been provisioned or independently inspected.

## 1. User credentials and sessions

### Sign-in identity

- New self-service accounts are created only after Google, GitHub, or Discord confirms a verified email address. Password-only registration is rejected by the API.
- Existing legacy email/password accounts may still sign in. Passwords are stored as Argon2 password hashes, not plaintext.
- Password-reset links are random, single-use, expire after 30 minutes, and are stored in PostgreSQL only as SHA-256 token hashes. A successful reset replaces the Argon2 hash and revokes every active session for that user.
- OAuth state is high entropy, stored as a hash, expires, and is bound to a short-lived HttpOnly browser cookie. Provider access tokens are used to fetch identity and are not stored as CampusForge credentials.
- Login and password-reset endpoints use PostgreSQL-backed per-IP/account rate limits. These application limits supplement, but do not replace, a trusted ingress/WAF rate limit.

### Session protection

- After sign-in, the JWT is placed in the `campusforge_session` HttpOnly cookie; it is not returned as a bearer token in the login JSON body.
- The browser API client uses cookie credentials and removes the old legacy localStorage token key. The frontend must not persist session JWTs in localStorage or sessionStorage.
- JWTs contain a random session ID (`jti`). PostgreSQL stores the session ID, user ID, expiry and revocation state; each protected request checks that the session remains active.
- Logout revokes the server-side session. Password reset revokes all active sessions for the user. WebSocket sessions revalidate against the session table during their heartbeat.
- Cookie-authenticated state-changing requests require an exact configured frontend Origin. Credentialed CORS rejects wildcard origins.
- Production cookies are now forced to use `Secure; HttpOnly; SameSite=None; Path=/`; a production `COOKIE_SECURE=false` value cannot downgrade the cookie. Exact configured origins are checked individually when more than one frontend origin is configured.

## 2. Workspace owners and administrators

There is **no separate owner password, master API key, or owner login endpoint**. Owners and ordinary users authenticate through the same account/session flow. Privilege is determined by the authenticated user's current PostgreSQL `workspace_members.role` and board membership, not by a client-supplied role or a secret sent by the browser.

- Workspace owners/admins receive elevated workspace/board permissions only after the API verifies their membership.
- Only the current workspace owner can change another member's workspace role.
- The owner cannot change their own role through the role-management endpoint.
- The existing owner role cannot be changed through that endpoint.
- Assignable roles are limited to `member` and `admin`; the API rejects `owner`, `guest`, and unknown role names.
- Board viewers are read-only; ordinary members require explicit board membership for board-scoped operations.
- Invitations are email-bound, single-use and expire after seven days. A new invitation to the same address revokes the previous pending link. Roles are limited to member/admin; invitation links cannot grant owner status.
- Invitation tokens contain 32 bytes from the operating system's cryptographic random generator. PostgreSQL stores only the SHA-256 token hash; the raw token is returned only to the authenticated inviter and sent to the invited address when transactional email is configured.
- Newly generated links carry the token in the URL fragment, not the query string. The frontend moves it into tab-scoped session storage and removes it from the address bar before sign-in; fragments are not sent in HTTP requests or Referer headers. Legacy query links remain accepted for compatibility and are scrubbed client-side.
- Accepting an invitation requires the signed-in CampusForge account email and a matching Google OAuth identity. The Google OAuth flow verifies Google's `email_verified` claim before recording that identity. A verified Google email may link to an existing account only when it exactly matches that account's email; a different Google identity cannot replace an existing Google link, and GitHub/Discord auto-linking remains disabled.
- Invitation creation is rate-limited per inviter and recipient. The acceptance endpoint checks the token hash, expiry, revocation/used state, account email and Google identity server-side; client-side URL or session state is not an authorization decision.

**Important limitation:** CampusForge does not currently implement its own TOTP/WebAuthn MFA or an owner-only step-up challenge. Enable MFA/passkeys on the Google, GitHub or Discord identity-provider account used by every workspace owner/admin. Use a dedicated owner account, protect its recovery email/phone, and avoid sharing that account. Application-level owner MFA remains a separate security enhancement and a launch consideration.

## 3. Server-side keys and credentials

Keep the following values only in the Rust API's protected environment (for hosted services, Render's encrypted environment-variable settings). Do not put them in Vite variables, browser code, localStorage, logs, issue comments, screenshots, or Git.

| Secret / credential | What it protects | Handling requirement |
|---|---|---|
| `JWT_SECRET` | Signs and verifies CampusForge sessions | Unique per environment; production value is 32 random bytes encoded as 64 hex characters |
| `DATABASE_URL` | PostgreSQL runtime connection | Use the DML-only runtime role, TLS `sslmode=verify-full`, and never a database-owner credential in the API |
| `MIGRATION_DATABASE_URL` | One-off schema migrations | Keep separate from runtime URL; use only for the protected migration release operation |
| Google/GitHub/Discord client secrets | OAuth token exchange | Server only; one credential per provider/application/environment |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Private object storage | Branch/environment scoped, minimum read/write scopes, never reuse preview credentials for production |
| `RESEND_API_KEY` | Transactional email delivery | Server only; create a least-privilege sending key and rotate it if exposed |
| `CAMPUSFORGE_AI_API_KEY` | Optional Track B provider | Server only and remains unconfigured/disabled pending provider/privacy/cost approval |

Only public configuration such as `VITE_API_BASE_URL` and non-secret feature flags belongs in the browser build. OAuth client IDs are public identifiers; their client secrets are not.

### Generate the production JWT signing key

Run this locally in a trusted terminal (not in ChatGPT, a GitHub issue, a source file, or a frontend environment):

```bash
openssl rand -hex 32
```

Copy the generated 64-character hexadecimal value directly into the Render **production Rust API** `JWT_SECRET` protected environment setting. Do not reuse the preview key. The application now rejects the repository sample placeholder and rejects production signing keys that are not 64 hex characters or do not pass the basic distinct-byte sanity check. This validates format and catches common weak values; it cannot mathematically prove how a secret was generated.

The production Render Blueprint now declares `JWT_SECRET` as a manually supplied secret (`sync: false`) rather than generating a value with an unknown encoding. The example environment file leaves it blank and documents the generation command.

## 4. Key rotation and incident response

Treat a key as compromised if it is committed, sent in chat, copied into a ticket, printed in logs, included in a frontend bundle, or shared with an untrusted person.

1. Revoke/rotate the affected provider key, storage credential, email key, database password, or OAuth client secret at its issuing provider.
2. Update only the corresponding protected API environment variable; keep preview and production values separate.
3. For a compromised `JWT_SECRET`, generate a new unique key, update the API environment and restart/redeploy the API. All existing JWTs will stop verifying, so users must sign in again; the database session rows do not make an old signing key valid.
4. Review provider audit logs and Render/GitHub access logs for unexpected use. Check source history and CI artifacts, not just the current file tree.
5. If a secret entered Git history, revoke it first. Removing the line from the latest commit does not make the old value safe; assess history cleanup and notify collaborators before rewriting shared history.
6. Record the rotation date, affected environment, owner, and completion evidence without recording the secret value.

Never send a secret to an assistant or paste it into a support request. Share only the variable name and a redacted error message.

## 5. Production owner/account release checklist

| Check | Required evidence | Current state |
|---|---|---|
| JWT key strength | Production Render secret generated using `openssl rand -hex 32`; API starts successfully | Code validation added; production service/secret not provisioned |
| Preview/production separation | Separate JWT, OAuth, database, storage and email credentials | Documented and required by deployment template; production values not provisioned |
| Owner MFA | MFA/passkey enabled on owner identity-provider accounts | Provider-side operator action; not verifiable from repository |
| Runtime DB least privilege | Production API uses `campusforge_app_runtime`, not database owner/migration role | Role was verified DML-only; production API service not created |
| Cookie transport | Production HTTPS; Secure + HttpOnly cookie; exact Origin allowlist | Code hardened; production HTTPS cutover not accepted |
| Owner role boundary | Owner-only role management; no self-demotion/owner reassignment; role changes audited | Application checks present; two-account browser acceptance pending |
| Secret exposure review | Git history, Render logs, build artifacts and frontend bundle reviewed; no credentials exposed | Not yet certified by a complete historical secret scan |
| Edge protection | Trusted proxy overwrites forwarding headers; ingress/WAF rate limiting enabled | Still pending production/ingress setup |
| Recovery | Owner recovery mailbox/provider MFA recovery codes protected and stored offline | Owner-side operational action |

## 6. What not to share

Never share actual values for `JWT_SECRET`, database connection strings, OAuth client secrets, Resend keys, storage access/secret keys, session cookies, password-reset URLs/tokens, or provider access tokens. A screenshot with an unredacted secret is a credential disclosure and should trigger rotation.

For security review, share the variable **name**, whether it is configured, its environment (preview or production), and a redacted error. Never share the value itself.


## 7. Browser execution policy

The integrated preview and production Blueprint now define a Content Security Policy. It defaults to same-origin resources, blocks plugin/object embedding, blocks all framing, and limits scripts to same-origin code. Google Fonts are explicitly allowed because the UI imports the Inter and JetBrains Mono font families. User-uploaded image previews use blob URLs, so `blob:` is allowed only for image/frame/worker sources. The preview API and WebSocket host are explicitly allowlisted.

The production frontend CSP currently names the planned API hostname `campusforge-production-api.onrender.com`. Confirm that Render's assigned service hostname matches this exact origin (and `VITE_API_BASE_URL`) before the first production frontend build; update both entries together if it differs.


## 8. Owner/admin MFA enrollment at identity providers

CampusForge currently does not issue or verify an application-level TOTP/WebAuthn challenge, and it cannot read whether Google, GitHub, or Discord MFA is enabled for the identity returned by OAuth. Therefore this is an operator-enforced release requirement, not an application-enforced guarantee.

For every Google, GitHub, or Discord identity that can sign in to an owner/admin CampusForge account:

1. Enable the provider's 2-step verification / MFA.
2. Prefer a passkey or hardware security key, with an authenticator-app TOTP method as a recovery-capable alternative. Avoid relying on SMS as the only second factor.
3. Generate and store the provider's recovery codes in a separate trusted password manager or offline recovery location. Never store them in CampusForge, Git, tickets, or chat.
4. Sign out and test a fresh sign-in with the second factor before removing any previous recovery method.

Official setup instructions:
- Google: https://support.google.com/accounts/answer/185839
- GitHub: https://docs.github.com/en/authentication/securing-your-account-with-two-factor-authentication-2fa
- Discord: https://support.discord.com/hc/en-us/articles/219576828-Setting-up-Multi-Factor-Authentication

Do not claim owner MFA is enforced by CampusForge until an application-level second-factor flow is implemented and tested. A provider's MFA is the current compensating control.
