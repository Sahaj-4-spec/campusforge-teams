# Track B — AI Project Assistant and Intelligent Collaboration

**Status:** Integrated into `main` — read-only assistant, Project Pulse, and human-approved proposals merged; AI remains disabled by default  
**Repository:** `Sahaj-4-spec/campusforge-teams`  
**Foundational integration commit:** `bced1af502303b86bfb17d0eabdac18ea2985dc1` (PR #41)  
**Current branch:** `main`  
**Track A relationship:** Session-revocation hardening and Track B capabilities are included in the same integrated release; production acceptance gates remain in force.

## 1. Purpose

Track A deliberately delivered the non-AI CampusForge Teams product. Track B begins the separately scoped AI capabilities that were deferred from Track A:

- A contextual AI project assistant for questions about a user's authorized workspace and project.
- Concise project, board, and task summaries.
- Meeting-note summarization and extraction of decisions and proposed action items.
- Task breakdown and subtask proposals.
- Explanations of blockers, overdue work, workload patterns, and project progress.

This file establishes the initial product and engineering boundary. The read-only assistant slice, Project Pulse and human-approved proposal workflow are merged into `main`. The isolated preview can additionally run a deterministic, provider-free assistant simulator; it is not a generative model. The live OpenAI-compatible provider remains disabled until an endpoint, model, credential, privacy review and hard spend cap are approved. The generic provider integration runbook was merged in PR #85 (main commit `2cccc97`); it documents the exact Chat Completions contract and server-only setup without selecting a vendor or exposing credentials.

## 2. Initial product principles

1. **Assist, do not take over.** AI outputs are suggestions. Creating, editing, assigning, moving, or deleting CampusForge records requires an explicit user action and the existing API's authorization checks.
2. **Respect the current user's access.** AI context is assembled server-side from records the authenticated user is authorized to read. Workspace or board membership is checked before retrieval.
3. **Keep tenants separate.** Every conversation, context lookup, proposal, and audit record is scoped to the authorized user and workspace. Cross-workspace retrieval is prohibited.
4. **Show evidence.** Answers about CampusForge data should reference the records used (for example, task, board, or meeting-note links). The assistant must distinguish stored facts from generated interpretations.
5. **Keep credentials server-side.** Provider keys and credentials must never reach the browser, Vite variables, source control, or model-visible context.
6. **Make failure safe.** Timeouts, provider failures, malformed output, quota exhaustion, or missing permissions must not trigger partial or unreviewed mutations.
7. **Protect private data.** Minimize the context sent to a provider, avoid sending unrelated workspace content, and establish provider data-retention and training terms before production use.

## 3. Proposed MVP

### B0 — Scope and safety foundation

- Confirm the first user journeys and success criteria.
- Decide what data classes can be sent to an external model.
- Choose the initial AI provider and hosting/data-processing terms.
- Define retention, deletion, user disclosure, budget, and rate-limit policies.
- Threat-model prompt injection, cross-tenant access, tool misuse, and sensitive-data leakage.

### B1 — Provider abstraction and feature controls

**Implemented on this branch:**
- Added a provider-neutral OpenAI-compatible chat-completions adapter in `server/src/ai.rs`.
- Configured model, endpoint, key, timeout, request size, and output limits exclusively through backend environment variables.
- Added the `CAMPUSFORGE_AI_ENABLED` kill switch; it defaults to disabled and the UI reports an unavailable state when provider settings are missing.
- Added per-user (10/minute), shared per-workspace (120/hour), and configurable daily request ceilings (defaults: 100/user and 1,000/workspace) for assistant provider requests using the existing PostgreSQL rate-limit table. Daily ceilings are request guardrails, not dollar-denominated billing limits. Proposal endpoints also enforce per-user minute limits plus shared per-workspace hourly limits; every rate-limit key is SHA-256 hashed to the schema's 64-character bucket constraint.
- Disabled HTTP redirects and require HTTPS provider endpoints, except loopback HTTP for local development.
- Normalized provider failures and reject empty or oversized responses.

**Local model option:** the existing adapter can connect to an Ollama instance running beside the CampusForge Rust API in local development. This uses loopback HTTP without a vendor API key; hosted Render cannot reach a model on a user's laptop through `localhost`. See [Local model setup](LOCAL_MODEL_SETUP.md) for the safe development configuration and hosted-network boundary.

**Still required outside the codebase for hosted model use:** choose whether to use a secured self-hosted model gateway or an approved external provider, review data-processing/retention terms and data residency, set a spend ceiling where applicable, configure server-side access credentials, and verify live model behavior. No provider key is committed or sent to the frontend. The global environment kill switch remains off by default.

### B2 — Authorized context retrieval

**Implemented on this branch:**
- Reuses the existing authenticated `WorkspaceUser` extractor.
- Loads only boards and tasks in the selected workspace that the user may access as a board member or workspace owner/admin.
- Supports an optional board/project scope and rejects inaccessible project IDs.
- Limits context to 20 boards and 35 tasks, truncates long descriptions, and labels records with evidence references.
- Treats project records and conversation history as untrusted content in the model prompt.
- Does not expose SQL, arbitrary query tools, or cross-workspace retrieval. Meeting notes, shared-channel messages, and a selected clean text file are included only in their corresponding modes, after the same explicit data-sharing acknowledgement and scope checks.

**Implemented test coverage:** PostgreSQL-backed context integration tests verify workspace isolation, board membership, meeting-note scope, shared-channel scope, and clean-file authorization. Proposal integration tests verify owner/member write access, viewer/outsider denial, assignee membership, and board-fingerprint drift detection. Adversarial prompt-injection tests against a live provider and browser-based two-account testing remain acceptance gates.

### B3 — Read-only assistant and summaries

**Implemented on this branch:**
- Added a responsive assistant panel with project scoping and in-memory conversation history.
- Added Ask, Agent, Research, Summary, Task Plan, Risk Review, Meeting Notes, Team Chat, and Document modes.
- Added source-reference chips, token-use metadata, suggested prompts, and clear unavailable/disabled states.
- Added structured JSON task-plan previews with an explicit "suggestions only" notice.
- Rendered AI output as plain text; no generated HTML is injected into the page.
- All requests remain read-only; the API returns `actions_applied: false`.
- The task-plan JSON schema, task count, priority, estimate, field lengths, and source references are validated server-side; model-invented source IDs are removed.
- A data-sharing acknowledgement is required in the UI and is checked again by the API on every provider request. The notice covers the prompt, recent conversation, and context selected by the current mode.
- Changing project, mode, file, or workspace clears the in-memory conversation and resets acknowledgement. Changing workspaces remounts the assistant.

**Provider-free preview simulator:** the isolated preview may set `CAMPUSFORGE_AI_PREVIEW_MODE=true` while keeping `CAMPUSFORGE_AI_ENABLED=false`. The simulator provides deterministic summaries, risk signals, internal research extracts, agent-style planning suggestions, meeting/chat/file record extraction and follow-up proposals. Agent and Research modes load only the authenticated user's authorized boards/tasks, meeting notes and shared-channel messages; direct messages, unselected files and public-web content are excluded. It reuses server-side authorization, redaction, request limits and the human-approved proposal workflow, and makes no external HTTP/model call. The UI clearly labels these results as deterministic preview output, not generative AI. See [AI assistant preview testing](AI_ASSISTANT_PREVIEW_TESTING.md).
- The assistant cannot autonomously mutate projects. Task plans are persisted as structured proposals and require explicit approval through the separate proposal review endpoint; permissions, destination membership, expiry and source state are revalidated at approval time.

**Intentionally deferred:** persistent conversations and user preferences remain off until an explicit retention/export/deletion policy and access model are approved; prompts and answers are not stored by default. Streaming remains deferred until incremental response parsing, output validation, and sensitive-data redaction can be guaranteed before any content reaches the browser. Meeting-note, shared-channel chat, and clean UTF-8 file summaries are supported through separate modes with mode-specific context.

### B4 — Human-approved action proposals

**Implemented in the integrated candidate:**
- Persist structured task proposals scoped to workspace, board and destination list.
- Review saved proposals in a dedicated drawer with approve/reject controls and recent audit history.
- Re-check write permissions, membership, destination list, assignee membership, expiry, status and SHA-256 source fingerprint at approval time.
- Apply task creation and audit writes in one transaction; repeat application is rejected.
- Store structured proposed task data and metadata-only audit events, not original prompts or raw model completions.

### B5 — Evaluation and controlled release

- Test factual grounding, source attribution, refusal behavior, prompt-injection resistance, and output validation.
- Test cross-workspace and cross-board access with separate users and roles.
- Measure usefulness, latency, failure rate, token consumption, and cost.
- Provide a kill switch and a documented rollback path.
- Release only after privacy, security, cost, accessibility, and user acceptance gates pass.

## 4. Implemented technical shape

The existing application remains the system of record:

- **Frontend:** React/Vite assistant panel in `client/src/components/AiAssistantPanel.jsx`.
- **Backend:** Rust/Axum routes and an OpenAI-compatible `/chat/completions` adapter in `server/src/ai.rs`. The interface is configured by endpoint/model/key rather than a hard-coded vendor, but the initial wire protocol is OpenAI-compatible.
- **Authorization:** Existing `WorkspaceUser` authentication and workspace membership; board context is further restricted to board members or workspace owners/admins. All retrieval is server-side.
- **Context:** Each request sends only bounded context for the selected mode. Ask/Summary/Agent/Research/Task Plan/Risk Review use authorized board/task records; Agent and Research also include authorized meeting notes and shared-channel messages; Meeting Summary includes authorized meeting notes and action items; Chat Summary excludes direct messages; File Summary can include one selected, verified clean UTF-8 text file up to 128 KB. Agent/Research do not access unselected files or the public web. All provider-bound context requires explicit data-sharing acknowledgement.
- **Conversation:** Browser-panel memory only. Messages are not persisted in PostgreSQL, and closing the panel clears the current conversation.
- **Writes:** The assistant response itself never applies actions and returns `actions_applied: false`. A task breakdown can be saved as a durable proposal, then separately approved or rejected through the proposal review API. Approval rechecks current permissions and project state and applies tasks transactionally.

### API contract

- `GET /api/ai/status` — authenticated workspace status and supported modes.
- `POST /api/ai/assistant` — authenticated read-only request.
- `GET /api/ai/insights` — authenticated, provider-independent Project Pulse dashboard data. Accepts an optional `board_id` query parameter and applies the same board-member or workspace owner/admin scope as assistant context reads.
- `GET /api/ai/files` — authenticated, permission-filtered list of clean, supported text files (max 128 KB) that are eligible for AI document summaries. Accepts an optional `board_id` and returns only file identifiers and display metadata, never storage keys or object URLs. It is limited to 30 requests per user per minute and 300 per workspace per hour.
- `GET/POST /api/ai/proposals` — list or save validated workspace/board-scoped task proposals.
- `GET /api/ai/proposals/audit` — list metadata-only proposal review events.
- `POST /api/ai/proposals/{proposal_id}/apply` and `/reject` — perform explicit human review, rechecking permissions and source state.

Example request:

```json
{
  "prompt": "What is at risk this week?",
  "mode": "risk_review",
  "board_id": null,
  "acknowledged_data_sharing": true,
  "file_id": null,
  "history": []
}
```

Supported modes are `ask`, `agent`, `research`, `summary`, `task_breakdown`, `risk_review`, `meeting_summary`, `chat_summary`, and `file_summary`. Prompt length is capped at 2,000 characters; up to eight user/assistant history messages are accepted, with each message capped at 1,800 characters. The request must include `acknowledged_data_sharing: true`; the API rejects requests without it. An optional `board_id` scopes retrieval to one authorized board. Without it, retrieval is limited to the caller's accessible boards within the selected workspace.

Mode-specific context is minimized:
- Ask, Summary, Task Plan, Agent and Research read only the bounded authorized board/task context; Agent and Research also load authorized meeting and shared-channel context for an evidence-based plan/brief.
- Meeting Summary loads up to 10 meeting notes from workspace-level notes and boards the caller may access, together with up to 40 separately authorized structured action items. Deleted chat messages and direct conversations are excluded from Team Chat before its 30-message limit is applied.
- Team Chat loads up to 30 shared-channel messages from workspace-level channels and boards the caller may access. Direct messages are explicitly excluded.
- Document first uses the scoped `GET /api/ai/files` picker, then requires `file_id` and loads only that file. The file must belong to the active workspace, be visible under the board/member policy, have `scan_status=clean`, use an allowed UTF-8 text media type, and be no larger than 128 KB. The stored byte length and SHA-256 checksum are verified, and the object read itself is byte-bounded. PDFs and images are not parsed or sent in this mode.

Changing the assistant mode, selected project, or selected document clears the in-memory conversation and requires a new acknowledgement. Agent and Task Plan outputs can be saved as durable proposals for review; the model cannot call write tools or mutate the workspace. A workspace member with board write permission must explicitly approve a proposal in the review drawer. The proposal API rechecks the target list, assignees, role, expiry and board fingerprint before transactional creation.

The response contains `answer`, `mode`, `model`, `generated_at`, cited `sources`, prompt/completion token counts when supplied by the provider, and `actions_applied: false`. File-summary requests must set `file_id` to the selected file UUID; other modes must leave it null. Only source references actually cited in the answer are returned in the `sources` list. The assistant endpoint remains read-only; a separate proposal endpoint stores suggestions, and the review workflow performs a fresh authorization check before any task creation.

### Project Pulse

Project Pulse is available independently of the external AI provider and does not send workspace data to an AI vendor. It returns:
- A transparent 0–100 health heuristic and the underlying overdue, blocked, due-soon, unassigned-priority, stale, and unestimated counts.
- A top-five focus queue with evidence signals and suggested human next steps.
- Assigned workload estimates, with work split evenly for tasks that have multiple assignees and missing estimates shown separately.
- Per-board health comparisons for the authorized boards in scope.

Project Pulse reads are limited to 30 requests per user per minute and 300 per workspace per hour. Board totals and task samples are read from one PostgreSQL repeatable-read snapshot; incomplete workspace samples return no overall health score and label the result partial. Sensitive Project Pulse and file-list responses use `Cache-Control: no-store`. The API reads up to 100 authorized boards and 5,000 tasks per response. When either cap is reached, `sample_capped` is true and the dashboard warns that the figures represent a bounded sample. Completion is inferred from Done/Complete/Completed/Closed/Resolved list names; blockers are inferred from Blocked/Stuck/On Hold list names. These are heuristics, not predictive analytics or AI-generated judgments. Users can narrow the dashboard to a single board for a more focused view.

### Provider configuration

The implementation is prepared for a generic OpenAI-compatible Chat Completions provider. No vendor, endpoint, model, or credential has been selected. See the [OpenAI-compatible provider integration runbook](OPENAI_COMPATIBLE_PROVIDER_SETUP.md) for the exact request/response contract, server-only Render settings, privacy review, preview safeguards, and staged activation procedure.

Configure these values only in the Rust API environment:

- `CAMPUSFORGE_AI_ENABLED=true`
- `CAMPUSFORGE_AI_API_BASE_URL=https://your-provider.example/v1` (the server appends `/chat/completions`)
- `CAMPUSFORGE_AI_API_KEY=...`
- `CAMPUSFORGE_AI_MODEL=...`

Hosted endpoints must use HTTPS. HTTP loopback is accepted only when both `CAMPUSFORGE_ENV=development` and `CAMPUSFORGE_AI_ALLOW_LOOPBACK_PROVIDER=true` are set. Production must leave that opt-in disabled. Provider DNS is resolved, checked against private/metadata destinations, pinned to the validated addresses, and sent without ambient proxy settings. Redirects are disabled. Keep the feature off until provider retention/training terms, disclosure, spend ceilings and privacy review are approved.

### Existing safety controls

- Fixed-window rate limits: 10 requests/user/minute and 120 requests/workspace/hour, plus configurable daily ceilings (defaults 100/user and 1,000/workspace). Proposal endpoints have per-user minute and shared workspace-hour limits.
- Provider call timeout: 45 seconds; output limit: 1,200 tokens and 12,000 characters.
- Provider response body is capped at 256 KB before JSON parsing. Provider DNS resolution and HTTP exchange share a 45-second request deadline; private, loopback (except explicitly opted-in unauthenticated development), link-local and metadata destinations are blocked, DNS results are pinned, ambient proxies are disabled, and redirects are not followed.
- File-summary storage reads are capped at 128 KB while streaming from local/S3 storage, then checked against recorded byte length and SHA-256. Only clean UTF-8 text files are eligible; no PDF parsing or OCR is implemented.
- Prompt size, history length/roles, context record counts and description lengths are bounded.
- Common private-key, API-key, bearer-token, JWT-like, database-URL and email patterns are redacted recursively from provider-bound text and sanitized responses. This is defense in depth, not a guarantee that every sensitive value can be detected.
- Project records and conversation history are identified as untrusted content; no tools, arbitrary SQL or autonomous writes are exposed.

SQLx migration `0014_ai_action_proposals.sql` stores structured proposals and metadata-only audit events; it does not store prompts or raw provider completions. The integrated candidate uses `0015_revocable_auth_sessions.sql` for Track A session revocation so the already-applied proposal migration version 14 remains unchanged.

## 5. Security and privacy requirements

- Enforce workspace and resource authorization before every context read and again before every proposed mutation.
- Treat retrieved user content as untrusted input; it cannot override system policy or grant tools/permissions.
- Start with read-only model capabilities. Any future tool/action interface must use allow-listed server functions, strict input schemas, and user confirmation.
- Keep provider API keys, database credentials, and session tokens outside model context and client responses. A controlled internal system instruction is necessarily included in model context; model responses must never disclose that instruction or implementation details.
- Apply pattern-based redaction to prompts, conversation history, serialized workspace text and provider responses before returning them. This detects common credential, database-URL, JWT-like token and email patterns but cannot guarantee detection of every sensitive value; data minimization and provider privacy review remain required.
- Define conversation retention, export, and deletion behavior before persisting sensitive prompts or completions.
- Review each provider's data processing, storage region, retention, and model-training terms before using real user content.
- Apply per-user/workspace request limits, token budgets, spend ceilings, and an administrator kill switch.
- Log security-relevant approvals and failures without copying unnecessary private prompt content into logs.

## 6. Acceptance gates

Track B is not ready for production until all applicable checks pass:

- Authenticated user cannot retrieve another workspace's or unauthorized board's context.
- Prompt injection in comments, task descriptions, files, chat, or meeting notes cannot change server policy or invoke unapproved actions.
- No mutation occurs until the user confirms a validated proposal.
- Authorization and resource state are re-checked at apply time.
- Provider secrets are absent from browser bundles, logs, and Git history.
- Provider timeouts, invalid JSON, refusals, retries, and quota exhaustion fail safely.
- Conversation prompts and completions are not persisted in the current release. Retention/export/deletion tests become mandatory before any future conversation-persistence feature is introduced.
- Provider data-handling terms and user-facing AI disclosure are approved.
- Security, privacy, cost, accessibility, and multi-user acceptance are signed off.

## 7. Explicit non-goals for the initial MVP

- Autonomous task/project mutations or background agents acting without confirmation.
- Cross-workspace answers or organization-wide data aggregation.
- Training or fine-tuning models on CampusForge user content.
- Uploading complete workspaces or arbitrary files to a provider by default.
- Video meeting transcription, call recording, or external calendar synchronization.
- A commitment to a particular provider, model, or paid AI plan before comparative evaluation.

## 8. Current execution status

**Implemented in main:** nine assistant modes, including a bounded Agent planner and internal Research brief; authorized, bounded board/task, meeting-note, shared-channel and clean text-file context; provider URL/DNS protections; pattern-based sensitive-data redaction; explicit data-sharing consent; validated task-plan previews with human-approved proposal creation; Project Pulse analytics; provider rate limits; and responsive accessible dialogs. PR #49 is merged and includes SHA-256 proposal rate-limit keys, shared workspace proposal throttling, configurable daily AI request ceilings, PostgreSQL-backed role/assignee/fingerprint regression tests, and environment documentation. The B5 offline evaluation suite adds deterministic regression checks for adversarial project text, malformed provider payloads, private-key redaction and task-plan bounds. PR #58 merged the B5 offline-evaluation suite into main. The PR's CampusForge CI and Security workflows passed, including frontend build, Rust compile/unit tests, dependency audit, and CodeQL. The final submission package was merged through PR #68; its post-merge CI and Security workflows also passed on main commit `75e66f58736ea1faaf76908a8fe3b3d60d204ccd` (86 Rust tests passed, zero failures). AI remains disabled by default pending external provider, privacy, and cost approval.

**Odysseus-style workspace boundary:** Agent is a bounded planner, not an autonomous background worker. It prepares validated task suggestions from authorized records and hands them to the existing human-approval workflow. Research is internal workspace research, not internet search. No arbitrary SQL, MCP servers, external tool execution, durable assistant memory, scheduled agents, or autonomous project writes are introduced by this phase. The provider-free preview remains deterministic and does not become generative AI.

**Still gated before a production release:**
- External AI provider selection, data-processing/retention terms, training-use confirmation, DPA/legal review, encrypted provider key, cost ceilings and live-provider verification. The feature stays disabled by default until an operator provisions these items.
- Durable conversation history and a dedicated AI audit schema are intentionally not added yet. Conversations remain in-memory only and are cleared on scope changes/close. A persistence migration must be added after the Track A migration sequence is reconciled and a retention/deletion schedule, user export/delete behavior and access policy are approved. Do not store prompt/answer bodies by default.
- Streaming responses remain deferred. The current bounded response path preserves full-response validation and redaction; streaming needs an incremental redaction/validation design before it is safe.
- File summaries support clean UTF-8 text only. PDF parsing, OCR, image understanding and archive extraction are not implemented.
- Automated tests run in CI. The remaining Track B acceptance work is documented in [Track B Evaluation and Release Gates](EVALUATION.md): two-account browser checks, accessibility review, synthetic prompt-injection evaluation against the selected live model, provider-egress tests, cost/load tests and production data-handling sign-off.
- AI provider credentials must remain outside the repository and frontend. The implementation remains disabled by default until a provider, privacy terms, and a hard monetary budget are approved. Request-count limits are not a monetary spend cap.



## B4 — Durable human-approved proposals (merged into main)

The integrated main release adds a durable review workflow on top of the existing authenticated API and SQLx/PostgreSQL data model. Migration 0014 is applied on the current `campusforge_app` database; migrations 0015–0017 are also recorded successful.

- The assistant still produces a read-only task plan. Saving the plan creates a structured proposal; it does not create tasks.
- A proposal is scoped to the authenticated workspace, board, and destination list, and expires after 24 hours.
- Only workspace owners/admins and board members with a write role may create, approve, or reject a proposal. Viewer access is read-only.
- Approval rechecks live workspace/board membership, destination-list scope, and all assignees. It also compares a SHA-256 fingerprint of the source board/list/task state captured when the proposal was created. A changed project causes the proposal to become stale rather than applying an outdated plan.
- Approved tasks, assignees, the proposal status change, activity event, and audit metadata are written in one PostgreSQL transaction. The proposal row is locked, so a proposal cannot be applied twice.
- Rejection, expiry, stale detection, creation, and application are recorded in `ai_action_audit_events`. The audit contains event metadata and task identifiers/counts only; prompts, model answers, secrets, and raw workspace content are not persisted.
- Existing `WorkspaceUser` authentication and the existing session issuer are reused. No parallel JWT format or client-supplied identity is introduced.

Migration: `server/migrations/0014_ai_action_proposals.sql` (applied and retained in SQLx journal).

Endpoints:
- `GET /api/ai/proposals` and `POST /api/ai/proposals`
- `POST /api/ai/proposals/{proposal_id}/apply` and `POST /api/ai/proposals/{proposal_id}/reject`
- `GET /api/ai/proposals/audit`

The migration is additive and recorded as applied by the SQLx migration journal. Migration 0014 adds AI proposals; migration 0015 adds revocable auth sessions; migration 0016 scopes notifications by board; migration 0017 preserves proposal history. Keep all applied migration versions unchanged. Production use still requires provider/legal/privacy gates, a dedicated production API using the verified DML-only `campusforge_app_runtime` role, private S3 storage, a private reachable ClamAV scanner, backup/restore proof, provider credentials, and multi-account browser acceptance checks.


## 10. Final B5 verification record (30 November 2026)

**B5 deterministic acceptance status: complete and merged into `main`.** The B5 offline-evaluation implementation and final submission documentation have passed repository CI and Security checks. This is deterministic code/CI acceptance; it does not mean the optional live AI provider has been approved or enabled.

- Final integrated `main` commit: `75e66f58736ea1faaf76908a8fe3b3d60d204ccd`.
- [Post-merge CampusForge CI — run 46368137645](https://github.com/Sahaj-4-spec/campusforge-teams/actions/runs/46368137645): passed.
- [Post-merge CampusForge Security — run 46368137618](https://github.com/Sahaj-4-spec/campusforge-teams/actions/runs/46368137618): passed.
- Rust backend: 86 Rust unit tests passed, 0 failed (85 in the main unit-test target and 1 migration/binary test; no ignored tests).
- Frontend production build and static-host, Save Locker encryption, optimistic Kanban task-move, and command-search tests: passed.
- Dependency audit and CodeQL JavaScript analysis: completed successfully.

**Dependency maintenance warnings:** `cargo audit` reported two unmaintained-crate warnings, not vulnerability findings: `chrono 0.4.45` (`RUSTSEC-2026-0543`) and `proc-macro-error2 2.0.1` (`RUSTSEC-2026-0173`). The advisory output stated that no fixed upgrade was available at the time of the audit. Keep both visible for dependency maintenance; the audit was successful but not warning-free.

Live-model evaluation, real two-account browser acceptance, accessibility sign-off, provider privacy/data-processing approval, and a hard provider spend ceiling remain external release gates. The AI provider remains disabled by default.
