# Track B — OpenAI-Compatible Provider Integration Runbook

**Status:** Integration contract prepared; no vendor selected, no credential configured, and live AI requests remain disabled.  
**Target environment:** Isolated Render preview only (`campusforge-api-test` + `campusforge-preview`).  
**Production:** Out of scope. Do not copy preview values or credentials to production.

## 1. Proposed integration shape

The proposed provider is a **generic OpenAI-compatible Chat Completions endpoint**, not a selected vendor. The Rust backend already contains the provider-neutral adapter in `server/src/ai.rs`. It is configured through server-side environment variables and does not require a provider-specific SDK.

The adapter expects all of the following:

- HTTPS base URL reachable through public DNS. The backend appends `/chat/completions` to the configured base path.
- Bearer-token authentication using the provider's API key.
- A model identifier accepted by that endpoint.
- A synchronous JSON Chat Completions request/response contract described below.

A provider is not compatible merely because it advertises an OpenAI-compatible API. Confirm its exact endpoint path, request fields, authentication format, response shape, and model support before configuring it.

## 2. Exact wire contract implemented by CampusForge

### Request

CampusForge sends an HTTPS `POST` to:

```text
<CAMPUSFORGE_AI_API_BASE_URL>/chat/completions
```

For example, if the provider's documented endpoint is `https://api.example.invalid/v1/chat/completions`, the base URL value is `https://api.example.invalid/v1`. The `/chat/completions` suffix is appended by the backend; do not include it twice.

Headers:
- `Authorization: Bearer <provider-key>`
- `Content-Type: application/json`

JSON fields sent:
- `model`: the configured model identifier.
- `messages`: system, recent conversation history, and the current user/context message.
- `temperature`: `0.2`.
- `max_tokens`: `1200`.

The backend does not currently provide custom provider headers, custom request-body fields, tool/function calling, streaming, or provider-specific parameter translation. The selected endpoint/model must accept the fields above.

### Response

The backend requires a non-empty text value at:

```text
choices[0].message.content
```

It optionally reads:
- `usage.prompt_tokens`
- `usage.completion_tokens`

A missing/empty/non-text content value, invalid JSON, non-success HTTP status, response body larger than 256 KiB, or answer larger than 12,000 characters is rejected. The adapter uses a 45-second request deadline and does not follow redirects.

**Compatibility gate:** Before selecting a provider/model, confirm that its endpoint returns this response shape and accepts `max_tokens`. If it requires a different route, authentication scheme, request field, or response shape, implement and test a dedicated adapter change first; do not weaken the current network/security checks to make it work.

## 3. Server-only Render configuration

Set values only on the isolated Rust API service:

- Service: `campusforge-api-test`
- Dashboard: https://dashboard.render.com/web/srv-dc1cmppksfps738hq2tg

| Environment variable | Value / handling |
|---|---|
| `CAMPUSFORGE_AI_ENABLED` | Keep `false` until all approval gates are signed off |
| `CAMPUSFORGE_AI_API_BASE_URL` | Provider's HTTPS base URL, without the final `/chat/completions` suffix |
| `CAMPUSFORGE_AI_API_KEY` | Provider secret; enter directly in Render's encrypted environment UI |
| `CAMPUSFORGE_AI_MODEL` | Exact model identifier supported by the chosen endpoint |
| `CAMPUSFORGE_AI_DAILY_REQUEST_LIMIT_USER` | Preview preparation value: `5` requests/day |
| `CAMPUSFORGE_AI_DAILY_REQUEST_LIMIT_WORKSPACE` | Preview preparation value: `25` requests/day |

The preview frontend flag `VITE_CAMPUSFORGE_AI_ENABLED` controls whether the assistant entry point is built into the UI. It is already enabled in the preview so the setup/unavailable panel can be inspected. This does **not** enable provider calls: the backend `CAMPUSFORGE_AI_ENABLED` kill switch remains authoritative.

Never:
- Put the API key in `VITE_*`, JavaScript, browser storage, a request from the browser, Git, issues, pull-request text, screenshots, or chat.
- Add a real credential to `render.yaml`, `.env.example`, CI variables, or a checked-in file.
- Enable the backend flag just to see whether a credential works.
- Use production Render services, production data, or a paid provider plan for initial acceptance.

The application currently requires a non-empty API key for hosted HTTPS provider endpoints. Local HTTP is permitted only for unauthenticated loopback development with both development opt-ins; it is not a preview integration path.

## 4. Privacy and data-handling review

Before any real workspace data is sent, record approval for each item below.

| Review item | Required evidence |
|---|---|
| Data Processing Agreement / terms | Provider terms reviewed by the data owner/legal reviewer |
| Training use | Written confirmation whether prompts/outputs are used for model training; opt out where supported and approved |
| Retention and deletion | Provider retention period, abuse-monitoring retention, deletion process, and any zero-retention eligibility documented |
| Data residency | Processing/storage regions selected and approved |
| Subprocessors | Provider subprocessor list reviewed |
| Security and incidents | Encryption in transit/at rest, access controls, breach notification, and incident terms reviewed |
| User disclosure | Clear notice of the data sent, purpose, provider, and how to use CampusForge without AI |
| Monetary spend control | Provider-side hard spending cap set, with alerts and a verified billing owner |
| Internal approval | Named privacy/security owner records a go/no-go decision |

CampusForge requires a per-request data-sharing acknowledgement. Depending on the selected mode, provider-bound content may include the user's prompt, recent conversation turns, authorized board/task data, authorized meeting notes, shared-channel messages, or one selected clean UTF-8 text file. Direct messages are excluded. File-summary mode is limited to supported clean UTF-8 text up to 128 KiB.

The application redacts common private-key, API-key, bearer-token, JWT-like, database-URL, and email patterns before provider use. This is defense in depth, not complete data-loss prevention; novel secrets and personal information may not match those patterns. Minimize data at source and use synthetic content until approval.

CampusForge does not persist assistant prompts or completions in its application database. Its request log records identifiers, mode, file identifier, token counts, and elapsed time rather than prompt/answer bodies. This does not control the selected provider's own request logging or retention; that is why provider terms must be reviewed separately.

## 5. Cost and abuse safeguards

The backend currently applies:
- 10 requests per user per minute.
- 120 requests per workspace per hour.
- Daily request ceilings configurable by environment.
- 1,200 maximum output tokens in the provider request.
- 45-second request deadline and 256 KiB provider-response body limit.

For the preview, the configured daily request ceilings are deliberately low: 5 per user and 25 per workspace. These are **request-count limits, not a dollar-denominated spend cap**. They cannot replace a provider-side hard spending limit. Do not enable live requests until the provider account's hard cap and billing alerts are verified.

## 6. Staged preview acceptance

### Stage A — No provider calls (current safe state)

- Confirm `CAMPUSFORGE_AI_ENABLED=false` on the API.
- Keep the assistant UI visible in preview only to inspect its setup/unavailable state.
- Confirm Project Pulse remains independently enabled and does not send workspace records to an AI vendor.
- Keep provider endpoint/model unset until a concrete provider is selected.
- Do not add a key.

### Stage B — Provider compatibility and privacy review

- Choose a vendor and model that implement the exact contract in section 2.
- Review the privacy checklist in section 4 and record the decision.
- Create a provider-side hard spend cap and alert.
- Use synthetic workspace records and fake prompt content for planned tests.
- Confirm that the chosen provider supports a non-production key/project and that the account has no unapproved auto-recharge or spend behavior.

### Stage C — Configure without activating

After the provider and model have been selected, enter the HTTPS base URL and model identifier in the API service's Render environment. Enter the key directly in Render's encrypted secret field only when the owner explicitly authorizes it. Keep `CAMPUSFORGE_AI_ENABLED=false`. Save/deploying these values must not be treated as permission to send prompts.

### Stage D — Explicit activation and live test (not authorized yet)

Only after explicit owner approval of provider, privacy terms, disclosure, provider-side spending cap, and a synthetic test plan:
1. Confirm the preview API still points to the isolated test database.
2. Keep the low daily request ceilings.
3. Turn on the API-side `CAMPUSFORGE_AI_ENABLED=true` for the preview only.
4. Verify a synthetic Ask/Summary request, token accounting, and provider billing usage.
5. Exercise provider timeout, HTTP 429, refusal, malformed/empty response, oversized response, and kill-switch-off behavior.
6. Run the prompt-injection, two-account authorization, proposal freshness/concurrency, and accessibility checks in `EVALUATION.md`.
7. Turn the backend flag off immediately if any privacy, egress, billing, or correctness check fails.

Do not move any of these values to production as part of preview acceptance.

## 7. Known limitations and release blockers

- No specific vendor, endpoint, model, or credential has been selected/configured.
- Live provider compatibility and factual-quality tests have not run.
- The generic adapter supports a specific Chat Completions request/response contract; non-matching endpoints need code changes and tests.
- Regex redaction cannot guarantee discovery of all sensitive values.
- Provider retention/training/data-residency terms, user disclosure, legal/privacy approval, and monetary spending cap are not yet recorded.
- Real two-account browser acceptance, live prompt-injection evaluation, provider-egress review, and accessibility sign-off remain open.

**Current decision:** prepared for a generic OpenAI-compatible provider; not activated. The preview API kill switch remains off, and no provider credential has been entered or exposed.
