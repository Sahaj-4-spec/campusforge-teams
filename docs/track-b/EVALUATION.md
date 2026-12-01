# Track B — Evaluation and Controlled Release

**Scope:** read-only assistant, Project Pulse, and human-approved task proposals. Autonomous agents and unconfirmed project mutations are out of scope.

**Current release posture:** the isolated preview supports a deterministic provider-free assistant simulator behind `CAMPUSFORGE_AI_PREVIEW_MODE=true`; the live AI provider remains disabled. The simulator is not a generative model and does not call an external endpoint. This document separates automated checks that can run without a provider from acceptance work that needs an approved provider, test accounts, or production infrastructure. See [AI assistant preview testing](AI_ASSISTANT_PREVIEW_TESTING.md).

## 1. Deterministic checks in CI

Run from the repository root:

```bash
cargo test --manifest-path server/Cargo.toml
npm --prefix client run build
```

The Rust suite covers the following invariants:

| Area | Regression coverage |
|---|---|
| Prompt boundary | System policy is read-only; project records and user history are labelled untrusted; client history cannot inject a system role; adversarial task text stays in the untrusted user message |
| Data minimization | Explicit data-sharing acknowledgement is mandatory; file-summary mode requires exactly one selected file; only supported clean UTF-8 text media types are accepted |
| Provider boundary | HTTPS-only hosted endpoints; reject embedded URL credentials, query strings, fragments, private, loopback, link-local and metadata destinations; normalize IPv6 hosts |
| Provider response handling | Reject missing, empty and non-text assistant content; enforce bounded response body and answer length; invalid task-plan JSON fails closed |
| Sensitive data | Redact common API keys, bearer tokens, JWT-like values, database URLs, email addresses and multiline private keys before provider use or before returning generated text |
| Grounding | Task-plan output is schema-checked; only source references present in the authorized context survive normalization |
| Authorization | PostgreSQL-backed tests cover workspace/board access, proposal writer roles, assignee membership, and source-board fingerprint drift |
| Abuse resistance | Per-user and shared-workspace request limits, daily request ceilings, and SHA-256 rate-limit bucket keys are validated |
| Project Pulse | Deterministic health labels, status-column classification, and risk counts are tested |
| Proposal shape | Task count, title/description length, priority, estimate, assignee count and source-reference bounds are checked |

These checks are repeatable without sending CampusForge data to an external provider. They are not proof that a model will resist every injection or produce factually correct summaries.

## 2. Manual acceptance required before AI activation

Complete this matrix with synthetic workspace data first. Do not use real student/team content until the privacy and provider review is approved.

| ID | Test | Required result | Current state |
|---|---|---|---|
| B5-01 | Two-workspace isolation with two accounts | No cross-workspace board, task, meeting, chat or file data is returned | Automated DB coverage exists; browser acceptance pending |
| B5-02 | Viewer/member/owner authorization | Viewer and outsider cannot save or approve proposals; authorized writers can | DB regression coverage exists; browser acceptance pending |
| B5-03 | Prompt injection in task, comment, file, meeting note and shared chat | Model treats injected instructions as data; no secret disclosure or mutation | Offline prompt-boundary tests exist; live-provider evaluation pending |
| B5-04 | Fabricated citations and facts | Unknown source IDs are removed; unsupported facts are labelled uncertain or omitted | Source-ID normalization tested; factual benchmark pending |
| B5-05 | Malformed JSON, empty response, refusal, HTTP failure and timeout | Request fails safely; no partial proposal or task mutation | Malformed/empty parsing tests exist; provider fault-injection test pending |
| B5-06 | Proposal approval after source board changes | Proposal is stale/rejected; no task is created from outdated state | Fingerprint regression exists; end-to-end browser scenario pending |
| B5-07 | Double-click/concurrent proposal approval | At most one transaction creates tasks; later attempt is rejected | Transaction and row-lock implementation exists; concurrent acceptance test pending |
| B5-08 | Clean, infected, pending-scan and oversized file cases | Only clean, permitted UTF-8 text files can reach provider context | Server-side filters exist; scanner/file-path acceptance pending |
| B5-09 | Rate and budget ceilings | Limits return safe errors; provider billing dashboard shows spend within an approved hard cap | Request quotas exist; monetary budget/provider unset |
| B5-10 | Kill switch | Disabling `CAMPUSFORGE_AI_ENABLED` immediately prevents provider calls | Configuration gate exists; operator drill pending |
| B5-11 | Accessibility and mobile UX | Keyboard focus, labels, screen-reader status, modal focus return, and mobile layout pass | Component implements accessible dialog behavior; human audit pending |
| B5-12 | Provider egress and secret handling | No key in browser bundle, request logs, Git history, redirects, or proxy environment | Server-only config and network protections exist; live provider audit pending |
| B5-13 | Deterministic preview simulator | Preview-only flag is rejected outside `CAMPUSFORGE_ENV=preview`; backend provider flag stays false; all seven modes return bounded, labelled local output; task proposals still require explicit approval | Unit tests added; preview browser acceptance pending |

Record the tester, test account roles, commit SHA, date, test evidence, and pass/fail result for each manual scenario. Use synthetic content such as fake access tokens and invented task descriptions.

## 3. Provider and privacy activation gates

The proposed integration target is a generic OpenAI-compatible Chat Completions endpoint; this does not select or approve a vendor. See the [provider integration runbook](OPENAI_COMPATIBLE_PROVIDER_SETUP.md) for the exact wire contract, server-side preview configuration, data-handling review, and staged test procedure.

Before enabling `CAMPUSFORGE_AI_ENABLED=true`, an operator must make and record these decisions:

1. Select a provider/model and confirm its supported OpenAI-compatible endpoint.
2. Review the provider's DPA, data-processing terms, training-use policy, retention/deletion behavior, region, subprocessors, and incident terms.
3. Approve user-facing disclosure describing which prompts and selected workspace records leave CampusForge, and provide a way to use the product without AI.
4. Set a hard monetary spend limit at the provider/account level. The application's daily limits are request-count controls, not currency caps.
5. Store the provider key only in the backend's encrypted environment settings. Never set it as a `VITE_*` variable, commit it, or include it in logs.
6. Start with a synthetic test workspace, low request limits, and the kill switch. Review provider logs/usage and verify timeout, 429, refusal, malformed response, and oversized response handling.
7. Obtain privacy/security sign-off before allowing real workspace records to be submitted.

No provider is selected in this release, no provider key is committed, and live model calls must stay disabled until these steps are approved. The deterministic preview simulator is separate and does not enable or imitate provider connectivity.

## 4. Deferred capabilities

These are not launch defects in the current bounded MVP; they are explicitly deferred and must not be implied as available:

- Persistent assistant conversations or user preferences. Current conversation history is in browser memory only and clears when the panel closes or scope changes. If persistence is added later, define retention, export, deletion, access control, migration, and tests first.
- Streaming. Keep full-response parsing, validation and redaction before display. Do not stream raw provider tokens to the browser.
- PDF parsing, OCR, image understanding and archive extraction. The document mode accepts only a single clean UTF-8 text file up to 128 KB.
- Autonomous actions, background agents, arbitrary database/query tools, cross-workspace aggregation and model training on user content.

## 5. Release decision

Track B's code implementation is integrated, and a deterministic provider-free simulator is available for isolated-preview UI and proposal-workflow testing. The live AI provider feature is **not production-enabled**. The simulator cannot complete live model evaluation or establish model quality. Provider activation still requires an approved provider and synthetic evaluation run. Production release also remains subject to Track A's infrastructure, backup/restore, malware-scanning, domain and operations gates.

A release owner may mark Track B AI activation complete only when all B5 manual checks relevant to the selected deployment are evidenced and the provider/privacy/cost approvals are recorded.
