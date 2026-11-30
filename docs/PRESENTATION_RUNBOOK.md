# CampusForge Teams — Presentation and Demo Runbook

**Prepared:** 1 December 2026  
**Deployed presentation code:** main commit `e5a8289d847985ea965f718990832feb23de0468` (PR #83). **Render deployment:** `dep-dc6sp0k0916s73fp4pg0`, status `live`.  
**Public preview:** https://campusforge-preview.onrender.com/

## 1. Start the demo

1. Open the public preview URL in a desktop browser.
2. On the sign-in screen, click **Explore the interactive demo**. No account or provider credentials are required for this browser-local path.
3. The app opens the synthetic **CampusForge Teams** board. The banner identifies the content as sample data and says changes stay in this browser.
4. Use the theme button in the top bar to switch between light and dark mode.

The demo uses synthetic people, tasks, rolling dates, comments and activity. Starting the demo does not create an account or post sample records to the API/PostgreSQL; the sign-in screen may still check whether OAuth providers are configured. Board, task, checklist, comment, activity and project interactions in demo mode are saved only in the current browser's local storage. Demo navigation hides the authenticated-only pages and controls. This mode is intended for a presentation, not for collaborating with real users.

## 2. Five-minute presentation path

| Time | Screen / action | What to explain |
|---|---|---|
| 0:00–0:40 | Sign-in page | CampusForge brings planning, delivery and communication into one team workspace. Mention verified-provider authentication as the intended account path; don't claim an OAuth provider works until tested in the configured preview. |
| 0:40–1:50 | **CampusForge Teams** board | Show the To do, In progress, In review and Done columns. Open a task to show its description, assignees, checklist, comments and activity context. |
| 1:50–2:40 | Move a sample task | Drag a task to another column. Explain that the authenticated product persists task order through the Rust API; in this presentation demo the move is local-only. |
| 2:40–3:25 | **ALTA Builder 30** board | Show the presentation walkthrough, calendar/deadline validation and completed visual-design sample tasks. Point out the upcoming due dates. |
| 3:25–4:10 | Theme toggle | Switch to dark mode and back. The preference is stored in the browser. |
| 4:10–5:00 | Release boundary | Explain the difference between the deployed preview and a production release. Be transparent that production infrastructure, email/OAuth verification, malware scanning, backup/restore and end-to-end acceptance remain open. |

## 3. What is implemented in the integrated source

- React/Vite workspace with Rust/Axum API and PostgreSQL/SQLx persistence.
- Boards, lists, tasks, assignments, comments, activity, invitations and workspace membership.
- Calendar/deadline planner, advanced task controls, notifications, files, chat, meeting notes and analytics.
- Cookie-based authenticated sessions, session revocation, origin checks, rate limits and verified-provider sign-up rules.
- Private object-storage adapter and Save Locker encryption.
- Track B read-only assistant workflow, Project Pulse and human-approved proposals. Live provider calls remain disabled; the preview simulator is deterministic and provider-free.
- Persistent light/dark theme preference and responsive navigation.

The presentation demo is a local sample experience. Do not use it as proof of server persistence, multi-user synchronization, OAuth, email delivery, file scanning or production acceptance.

## 4. Current release boundary

The public Render URL is the **preview**, not the production website. The v2 presentation frontend was deployed successfully on Render at commit `e5a8289d847985ea965f718990832feb23de0468` (deployment `dep-dc6sp0k0916s73fp4pg0`). The integrated preview configuration points its API client at `https://campusforge-api-test.onrender.com`. The API service has successful deployment/startup logs showing Neon and private object-storage checks, but a public `/api/health` HTTP response and signed-in end-to-end flow were not independently verified; use the browser-local demo for the presentation unless those are separately tested.

Production is not accepted yet. The separate production Blueprint requires reviewed Render billing for the standard Rust API and private ClamAV service. It also requires production-specific Neon database/storage credentials, a unique JWT signing secret, exact HTTPS origins, OAuth client secrets, a verified Resend sender, production migration 0018, backups/restore evidence, and two-account/browser/mobile/accessibility checks.

Track B live AI must stay disabled until provider selection, privacy/retention/legal review and a hard provider-side monetary spend cap are approved. The deterministic preview simulator is not a live generative model.

## 5. Before presenting

- Use a desktop browser and test the public preview URL before the session.
- Confirm the **Explore the interactive demo** label, v2 storage key, two boards and rolling due dates are present before your session.
- Use Dashboard, Projects, Timeline and the sample project boards. Help and authenticated/API-backed pages are hidden in demo mode; the dashboard task preview is local-only.
- Move a demo task, open a task detail, update a checklist/comment, and change the theme once.
- Do not enter real user data or credentials in the browser-local demo.
- Keep this runbook open as the production-readiness disclosure.
- If the preview API/OAuth is not configured, present the browser-local demo rather than asking an audience member to create an account.

## 6. Before calling it a production launch

Do not switch the preview frontend to a production API or database as a shortcut. Complete the gates in [Track A final acceptance](TRACK_A_FINAL_ACCEPTANCE.md) and [Production setup](PRODUCTION_SETUP.md), including paid-service approval, production secrets, scanner, migration, recurring backups/PITR and populated-data restore, custom domain/TLS, ingress controls, monitoring, privacy/retention and real two-account acceptance.
