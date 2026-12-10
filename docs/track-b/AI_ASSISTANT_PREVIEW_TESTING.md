# Track B — AI Assistant Preview Testing

**Environment:** isolated Render preview only.  
**Purpose:** exercise the assistant panel, authorized context retrieval, nine mode flows, task-proposal review and approval without configuring or calling a paid AI provider.  
**Important:** this is a deterministic rules-based simulator, not a generative model. It does not validate model reasoning, factual quality, prompt-injection resistance of a live model, provider latency or provider billing.

## 1. Safety configuration

The API preview service uses:

| Variable | Required preview value |
|---|---|
| `CAMPUSFORGE_ENV` | `preview` |
| `CAMPUSFORGE_AI_PREVIEW_MODE` | `true` |
| `CAMPUSFORGE_AI_ENABLED` | `false` |
| `CAMPUSFORGE_AI_DAILY_REQUEST_LIMIT_USER` | `5` |
| `CAMPUSFORGE_AI_DAILY_REQUEST_LIMIT_WORKSPACE` | `25` |

The preview mode gate is true only when the environment is exactly preview (case-insensitive), the preview flag is true, and the live-provider flag is false. It is rejected in production/development and cannot override `CAMPUSFORGE_AI_ENABLED=true`.

Do not add a provider endpoint, model, key, or any `VITE_*` secret. Do not set the live-provider flag to true for these tests. The deterministic code path returns before creating an HTTP client; no external model request is made.

## 2. Start the test

1. Open the CampusForge preview and sign in with an authorized test account.
2. Open **AI assistant**.
3. Confirm the header reads **Local preview · no provider** and the notice says **Deterministic preview mode**.
4. Confirm the consent checkbox describes internal CampusForge preview processing and explicitly says no external provider receives the records.
5. Select one project for board-specific scenarios, or keep all accessible projects selected for workspace-scope scenarios.
6. Acknowledge the notice before sending a prompt. Changing project/mode/file clears the conversation and requires a new acknowledgement.

The authenticated `GET /api/ai/status` response should return `enabled=true`, `preview_mode=true`, and `provider_configured=false`.

## 3. Exercise each assistant mode

| Mode | Test action | Expected preview behavior |
|---|---|---|
| Ask | Ask what is overdue or urgent | Returns a labelled, deterministic snapshot of the current authorized sample. It explicitly says free-form generative reasoning is unavailable in simulator mode. |
| Agent | Choose “Plan my next sprint” | Loads the authorized project/task, meeting-note and shared-channel context and returns a bounded deterministic plan with reviewable task suggestions. It does not invoke external tools or mutate records. |
| Research | Choose “Research project status” | Produces an internal evidence brief across accessible projects/tasks, meeting notes and shared-channel messages. It does not search the public web or include private direct messages. |
| Summary | Choose “Summarize this project” | Shows project count, task sample count, open/completed, overdue, due-soon, and high/urgent counts plus task references. |
| Task plan | Choose “Break down a deliverable” | Generates up to five rules-based follow-up suggestions sourced to existing open tasks. It does not mutate tasks. |
| Risk review | Ask for current delivery risks | Lists overdue and high/urgent task signals with source references. It does not infer blocker state because that field is not present in this assistant context. |
| Meeting notes | Select Meeting notes and summarize | Extracts authorized meeting titles, recorded agenda/notes/action items and structured action items. |
| Team chat | Select Team chat and summarize | Extracts authorized shared-channel messages only; direct messages and deleted messages are excluded by the context query. |
| Document | Select Document and choose an eligible file | Extracts a single clean, integrity-checked UTF-8 text file up to 128 KiB. PDFs and images remain unsupported. |

Every response is labelled as local preview output. Token usage is absent because no model is called.

## 4. Test the human-approved proposal workflow

1. Select a project with open tasks.
2. Select **Agent** or **Task plan** and send a starter prompt.
3. Review the deterministic suggestions and source references.
4. Choose a destination column using **Create in**.
5. Select **Save proposal for approval**.
6. In the proposal review drawer, inspect the proposed task fields and audit history.
7. Reject one proposal and confirm its state/audit event changes without creating tasks.
8. For a separate test proposal, approve it as an authorized writer and verify tasks are created only after the explicit approval action.
9. Repeat as a viewer or a user without board write access; save/approve must be denied by the existing backend authorization checks.

The simulator itself is read-only. Agent and Task Plan outputs are suggestions only. Only the separate proposal approval transaction can create tasks after permissions and project state are checked again.

## 5. Negative and security checks

- Set `CAMPUSFORGE_ENV=production` with preview mode true and provider flag false in a non-production test harness: assistant status must be disabled.
- Set the live-provider flag true with preview mode true: local preview mode must be false; no implicit fallback to simulation is permitted when provider configuration is incomplete.
- Remove the acknowledgement: the assistant request must return HTTP 400.
- Select an inaccessible board or file: no cross-board/workspace content may be returned.
- Use a pending/infected/oversized/non-text file: file summary must reject it.
- Verify response headers include `Cache-Control: no-store`.
- Verify Agent/Research context excludes direct messages and unselected file contents.
- Verify Research output clearly states that public-web search was not used in deterministic preview mode.
- Verify logs contain no prompt, conversation, task content, file text, API key, or provider request details.
- Verify the preview daily quota returns a safe rate-limit response at 5 requests/user or 25 requests/workspace.
- Verify `CAMPUSFORGE_AI_ENABLED=false` remains unchanged before and after the test.

## 6. What this does not complete

This preview mode makes the frontend, authorization, context scoping, file filtering, and proposal workflow testable without provider spend. It does **not** complete:
- selection/approval of a real OpenAI-compatible vendor or model;
- DPA, data-retention, model-training, residency, subprocessor and user-disclosure approval;
- a provider-side hard monetary spend cap;
- live model factuality, quality, prompt-injection and refusal evaluation;
- production activation.

Those gates remain mandatory before real prompts or workspace records can be sent to an external model.
