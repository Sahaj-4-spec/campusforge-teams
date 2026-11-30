# CampusForge Track B — Submission and Acceptance Record

**Submission date:** 30 November 2026  
**Repository:** [Sahaj-4-spec/campusforge-teams](https://github.com/Sahaj-4-spec/campusforge-teams)  
**Base branch:** `main`  
**Submission branch:** `track-b/submission-finalization-2026-11-30`  
**Track B implementation posture:** Integrated; deterministic CI/security checks passed  
**AI activation posture:** Disabled by default pending explicit provider, privacy, and monetary-budget approval  
**B5 deterministic acceptance status: complete and merged into `main`.** The offline evaluation suite, provider-response validation regressions, and submission acceptance record are integrated. The final main commit and post-merge test evidence are recorded below.

## 1. Executive summary

Track B adds optional AI-assisted project understanding to CampusForge Teams without handing control of project records to a model. The integrated implementation includes a read-only project assistant, Project Pulse analytics, and durable task proposals that require explicit human review and approval.

The implementation is integrated into `main`. The final B5 offline-evaluation change was merged in PR [#58](https://github.com/Sahaj-4-spec/campusforge-teams/pull/58). Its GitHub Actions CI and Security workflows completed successfully:

- [CampusForge CI — run 46163873989](https://github.com/Sahaj-4-spec/campusforge-teams/actions/runs/46163873989) — passed.
- [CampusForge Security — run 46163873962](https://github.com/Sahaj-4-spec/campusforge-teams/actions/runs/46163873962) — passed.

This record distinguishes completed implementation and deterministic regression coverage from checks that require a configured third-party provider, test identities, or production infrastructure. It does not claim that live-model evaluation or production AI activation has been completed.

## 2. Delivered capabilities

### B1 — Provider abstraction and feature controls

- Provider-neutral OpenAI-compatible chat-completions adapter.
- Server-only provider configuration; provider credentials are not part of the frontend bundle.
- Hosted provider destinations require HTTPS and are checked against unsafe URL/address classes; redirects are disabled.
- Timeouts, bounded request/context/response sizes, validated response parsing, and a fail-closed feature toggle.
- The assistant is disabled unless both backend and frontend feature flags are explicitly enabled.

### B2 — Read-only contextual assistant

- Seven assistant modes: Ask, Summary, Task Plan, Risk Review, Meeting Notes, Team Chat, and Document.
- Server-side retrieval is constrained to the authenticated user's authorized workspace and selected resources.
- Context is bounded and data-minimized. Retrieved project content and user history are treated as untrusted input, not instructions.
- Source references are normalized against the retrieved authorized context.
- Generated answers are displayed as text; the model is not given arbitrary database, network, or project-mutation tools.
- First-use data-sharing acknowledgement is required before selected project context is sent to a configured provider.

### B3 — Project Pulse

- Deterministic project/board health indicators, task-risk counts, and focus summaries.
- Health classifications derive from persisted project state, not unsupported model claims.
- Project Pulse shares the same feature controls and remains unavailable while AI is disabled.

### B4 — Human-approved task proposals

- Structured proposals can be created, listed, reviewed, applied, or rejected.
- Proposals are scoped to workspace, board, destination list, and authenticated membership.
- Applying a proposal rechecks current role, board/list access, assignee membership, and a source-state fingerprint.
- A changed source board makes the proposal stale rather than applying outdated task suggestions.
- Proposal application, task writes, and metadata audit entries are transactional and protected against repeat application.
- Proposal expiry is bounded; audit records store event metadata and task identifiers/counts, not raw prompts or model completions.

### B5 — Offline evaluation and release gates

- Provider completion parser rejects malformed, empty, null, and non-text payloads.
- System policy and untrusted project context are constructed separately.
- Regression coverage includes adversarial project text, malformed provider payloads, private-key redaction, malformed task-plan JSON, and output bounds.
- Manual evaluation requirements and provider/privacy/cost release gates are documented in [EVALUATION.md](EVALUATION.md).

## 3. Security and privacy controls

| Control | Implementation posture |
|---|---|
| Workspace isolation | Context is retrieved only after authenticated resource authorization |
| Prompt-injection boundary | Project records/history are explicitly untrusted; they cannot override the read-only system policy |
| Model action boundary | No autonomous mutations or arbitrary tools; proposals require human approval |
| Provider credentials | Backend-only environment configuration; never a `VITE_*` variable |
| Provider network | HTTPS in hosted environments, unsafe destination rejection, redirects disabled |
| Data minimization | Bounded, selected workspace/resource context |
| Sensitive-data handling | Pattern-based redaction for common secrets, bearer/JWT-like tokens, database URLs, email addresses and multiline private keys |
| Output validation | Bounded answer parsing, task-plan schema and source-ID validation |
| Abuse controls | Per-user and shared-workspace limits; configurable daily request ceilings |
| Persistence | No raw prompt/completion history persistence in this release |
| Default posture | AI provider calls are disabled by default |

Pattern-based redaction is defense in depth, not a guarantee that every possible secret or personal-data value will be detected. Minimize the selected context and complete provider privacy approval before using real workspace data.

## 4. Database and API integration

Track B reuses the existing Rust/Axum/SQLx backend, session issuer, PostgreSQL database, and workspace authorization model.

Track B proposal persistence uses migration `0014_ai_action_proposals.sql`; later migrations preserve session revocation, board-scoped notifications, and proposal history. Keep the existing migration sequence unchanged. The integrated release runbook records the environment-specific migration state; do not apply preview-only migrations to production by assumption.

Main proposal routes:

- `GET /api/ai/proposals`
- `POST /api/ai/proposals`
- `POST /api/ai/proposals/{proposal_id}/apply`
- `POST /api/ai/proposals/{proposal_id}/reject`
- `GET /api/ai/proposals/audit`

Assistant routes:

- `GET /api/ai/status`
- `POST /api/ai/assistant`

## 5. Reproducible deterministic validation

A one-command local acceptance script is included on this submission branch:

```bash
DATABASE_URL=postgres://<user>:<password>@localhost:5432/<database> \
  bash scripts/track-b-acceptance.sh
```

The script runs:

1. Render static-host regression tests.
2. Frontend dependency installation and production build.
3. Save Locker encryption, optimistic task-move, and command-search tests.
4. Rust backend compile check and complete unit tests.

Use a disposable PostgreSQL 16 test database. The script does not modify a hosted database, enable AI, or send workspace data to a provider.

The repository Security workflow separately runs frontend and Rust dependency vulnerability audits plus CodeQL JavaScript/TypeScript analysis. The B5 merge CI/security evidence above passed at the Track B B5 commit.

## 6. Required manual acceptance before live provider use

The following are deliberately not represented as completed by CI:

| Gate | Required evidence |
|---|---|
| Two-account workspace isolation | Two test identities prove no cross-workspace or unauthorized-board context is returned |
| Role-based proposal access | Viewer/outsider cannot create or approve; authorized writers can |
| Live-model prompt-injection evaluation | Synthetic adversarial content across task, comment, file, meeting-note, and chat sources |
| Factual grounding | Unsupported claims and fabricated citations are rejected or marked uncertain |
| Provider failure handling | Live 429, timeout, refusal, malformed response, oversized response, and HTTP failure drills |
| Concurrent approval | Browser or integration test demonstrates only one successful application |
| Provider egress and secret audit | No provider key in browser bundle, logs, Git history, redirects, or proxy environment |
| Accessibility/mobile audit | Keyboard, screen-reader labels/status, dialog focus, contrast, and mobile layout verified by a human tester |
| Cost and privacy approval | Provider terms, DPA/data region/retention/training review, user disclosure, and hard provider-account spend cap recorded |
| Kill-switch drill | Disable the backend feature flag and prove no provider calls occur |

Run these with synthetic data until the organization has approved the provider's data-processing terms and a hard monetary cap. The application's request quotas are not a currency spend limit.

## 7. Explicitly deferred capabilities

These are outside the bounded Track B release and must not be described as implemented:

- Autonomous agents, background agents, or unconfirmed task/project mutations.
- Persistent assistant conversation history or saved user preferences.
- Raw streaming of provider tokens to the browser.
- PDF parsing, OCR, image understanding, or archive extraction.
- Arbitrary workspace-wide aggregation or cross-tenant queries.
- Automatic meeting recording/transcription or external calendar synchronization.
- Live provider activation before privacy, legal, and cost approvals.

## 8. Release decision

**Track B implementation: complete and integrated.** The merged read-only assistant, Project Pulse, proposal workflow, abuse controls, and offline evaluation suite are present in the integrated source. B5 automated CI and Security workflows passed.

**Live AI activation: intentionally gated.** No provider is selected or configured, no provider credentials are committed, and the default feature flag remains off. Live-model acceptance, provider data-processing approval, hard spend limits, and real multi-account browser evidence are still required before AI may be enabled for real workspace data.

This is the accurate submission boundary: the Track B code deliverable and deterministic regression suite are complete; external/provider-dependent production sign-off is not.

## 9. Verified submission and post-merge CI (30 November 2026)

Track B submission documentation and the reproducible acceptance script were merged into `main` through PR [#68](https://github.com/Sahaj-4-spec/campusforge-teams/pull/68).

- Final merge commit: `75e66f58736ea1faaf76908a8fe3b3d60d204ccd`.
- [Post-merge CampusForge CI — run 46368137645](https://github.com/Sahaj-4-spec/campusforge-teams/actions/runs/46368137645): passed.
- [Post-merge CampusForge Security — run 46368137618](https://github.com/Sahaj-4-spec/campusforge-teams/actions/runs/46368137618): passed.
- Rust unit tests: 86 Rust unit tests passed, 0 failed.
- Frontend build, static-host tests, Save Locker encryption tests, optimistic Kanban tests, command-search tests, dependency audit, and CodeQL: passed.
- Submission report: [SUBMISSION.md](SUBMISSION.md).
- Deterministic local suite: [scripts/track-b-acceptance.sh](../../scripts/track-b-acceptance.sh).

The Rust dependency audit completed successfully with two **unmaintained-crate warnings**, not reported vulnerabilities: `chrono 0.4.45` (RUSTSEC-2026-0543) and `proc-macro-error2 2.0.1` (RUSTSEC-2026-0173). The advisory output stated no fixed upgrade was available at verification time. Keep these visible in dependency maintenance; do not represent the audit as warning-free.

This post-merge CI evidence confirms deterministic repository checks. It does not replace provider-dependent model evaluation, real two-account browser acceptance, accessibility review, or privacy/cost approval. The provider remains disabled by default.
