export const STORAGE_KEY = "campusforge-teams-demo-v2";

function dateInDays(days) {
  const value = new Date();
  value.setHours(12, 0, 0, 0);
  value.setDate(value.getDate() + days);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function timestampDaysAgo(days, hour = 10) {
  const value = new Date();
  value.setDate(value.getDate() - days);
  value.setHours(hour, 0, 0, 0);
  return value.toISOString();
}

const ids = {
  workspace: "10000000-0000-4000-8000-000000000001",
  currentUser: "20000000-0000-4000-8000-000000000001",
  board: "30000000-0000-4000-8000-000000000001",
  backlog: "40000000-0000-4000-8000-000000000001",
  progress: "40000000-0000-4000-8000-000000000002",
  review: "40000000-0000-4000-8000-000000000003",
  done: "40000000-0000-4000-8000-000000000004"
};

export function createId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return "demo-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);
}

// The demo records mirror the PostgreSQL entities in docs/ARCHITECTURE.md.
// They are synthetic, browser-local sample data and never write to the API.
export function createDemoData() {
  return {
    current_user_id: ids.currentUser,
    current_workspace_id: ids.workspace,
    workspaces: [
      {
        id: ids.workspace,
        name: "CampusForge Workspace",
        slug: "campusforge",
        created_at: timestampDaysAgo(45, 9)
      }
    ],
    users: [
      { id: ids.currentUser, full_name: "You", email: "you@example.local", avatar_url: null },
      { id: "20000000-0000-4000-8000-000000000002", full_name: "Aarav Mehta", email: "aarav@example.local", avatar_url: null },
      { id: "20000000-0000-4000-8000-000000000003", full_name: "Riya Sharma", email: "riya@example.local", avatar_url: null },
      { id: "20000000-0000-4000-8000-000000000004", full_name: "Kabir Singh", email: "kabir@example.local", avatar_url: null }
    ],
    workspace_members: [
      { workspace_id: ids.workspace, user_id: ids.currentUser, role: "owner" },
      { workspace_id: ids.workspace, user_id: "20000000-0000-4000-8000-000000000002", role: "member" },
      { workspace_id: ids.workspace, user_id: "20000000-0000-4000-8000-000000000003", role: "member" },
      { workspace_id: ids.workspace, user_id: "20000000-0000-4000-8000-000000000004", role: "member" }
    ],
    boards: [
      {
        id: ids.board,
        workspace_id: ids.workspace,
        name: "CampusForge Teams",
        description: "Plan, build, review, and ship the team collaboration platform.",
        visibility: "workspace",
        created_by: ids.currentUser,
        created_at: timestampDaysAgo(25, 10)
      },
      {
        id: "30000000-0000-4000-8000-000000000002",
        workspace_id: ids.workspace,
        name: "ALTA Builder 30",
        description: "Challenge milestones, deliverables, and review checkpoints.",
        visibility: "workspace",
        created_by: ids.currentUser,
        created_at: timestampDaysAgo(21, 10)
      }
    ],
    board_members: [
      { board_id: ids.board, user_id: ids.currentUser, role: "admin" },
      { board_id: ids.board, user_id: "20000000-0000-4000-8000-000000000002", role: "member" },
      { board_id: ids.board, user_id: "20000000-0000-4000-8000-000000000003", role: "member" },
      { board_id: ids.board, user_id: "20000000-0000-4000-8000-000000000004", role: "member" },
      { board_id: "30000000-0000-4000-8000-000000000002", user_id: ids.currentUser, role: "admin" },
      { board_id: "30000000-0000-4000-8000-000000000002", user_id: "20000000-0000-4000-8000-000000000002", role: "member" }
    ],
    lists: [
      { id: ids.backlog, board_id: ids.board, name: "To do", position: 1 },
      { id: ids.progress, board_id: ids.board, name: "In progress", position: 2 },
      { id: ids.review, board_id: ids.board, name: "In review", position: 3 },
      { id: ids.done, board_id: ids.board, name: "Done", position: 4 },
      { id: "40000000-0000-4000-8000-000000000005", board_id: "30000000-0000-4000-8000-000000000002", name: "To do", position: 1 },
      { id: "40000000-0000-4000-8000-000000000006", board_id: "30000000-0000-4000-8000-000000000002", name: "In progress", position: 2 },
      { id: "40000000-0000-4000-8000-000000000007", board_id: "30000000-0000-4000-8000-000000000002", name: "In review", position: 3 },
      { id: "40000000-0000-4000-8000-000000000008", board_id: "30000000-0000-4000-8000-000000000002", name: "Done", position: 4 }
    ],
    tasks: [
      {
        id: "50000000-0000-4000-8000-000000000001",
        board_id: ids.board,
        list_id: ids.backlog,
        title: "Map the onboarding experience",
        description: "Document the first-time experience from workspace creation through the first team invitation.",
        priority: "high",
        labels: [{ id: "demo-label-design", name: "Design", color: "#8A78D6" }],
        checklist: [
          { id: "demo-check-onboarding-1", title: "Review signup flow", is_done: true },
          { id: "demo-check-onboarding-2", title: "Map first workspace", is_done: true },
          { id: "demo-check-onboarding-3", title: "Draft invite states", is_done: false },
          { id: "demo-check-onboarding-4", title: "Validate mobile layout", is_done: false }
        ],
        due_date: dateInDays(2),
        position: 1,
        created_by: ids.currentUser,
        created_at: timestampDaysAgo(14, 9),
        updated_at: timestampDaysAgo(6, 9)
      },
      {
        id: "50000000-0000-4000-8000-000000000002",
        board_id: ids.board,
        list_id: ids.backlog,
        title: "Create empty states for boards",
        description: "Add helpful first-run guidance when a board or list has no tasks.",
        priority: "medium",
        labels: [{ id: "demo-label-research", name: "Research", color: "#6C9DB3" }],
        checklist: [
          { id: "demo-check-empty-1", title: "Collect examples", is_done: true },
          { id: "demo-check-empty-2", title: "Draft guidance", is_done: false },
          { id: "demo-check-empty-3", title: "Review copy", is_done: false }
        ],
        due_date: dateInDays(4),
        position: 2,
        created_by: ids.currentUser,
        created_at: timestampDaysAgo(12, 9),
        updated_at: timestampDaysAgo(12, 9)
      },
      {
        id: "50000000-0000-4000-8000-000000000003",
        board_id: ids.board,
        list_id: ids.progress,
        title: "Build the responsive workspace shell",
        description: "Implement navigation, dashboard summary, responsive layouts, and global task actions.",
        priority: "high",
        due_date: dateInDays(1),
        position: 1,
        created_by: ids.currentUser,
        created_at: timestampDaysAgo(17, 9),
        updated_at: timestampDaysAgo(2, 9)
      },
      {
        id: "50000000-0000-4000-8000-000000000004",
        board_id: ids.board,
        list_id: ids.progress,
        title: "Connect task interactions to the data model",
        description: "Keep task, list, assignee, comment, and activity records aligned with the planned relational schema.",
        priority: "medium",
        due_date: dateInDays(5),
        position: 2,
        created_by: ids.currentUser,
        created_at: timestampDaysAgo(11, 9),
        updated_at: timestampDaysAgo(5, 9)
      },
      {
        id: "50000000-0000-4000-8000-000000000005",
        board_id: ids.board,
        list_id: ids.review,
        title: "Review the PostgreSQL entity relationships",
        description: "Check workspace membership, board access, task assignments, comments, and activity history.",
        priority: "medium",
        due_date: dateInDays(3),
        position: 1,
        created_by: ids.currentUser,
        created_at: timestampDaysAgo(10, 9),
        updated_at: timestampDaysAgo(1, 9)
      },
      {
        id: "50000000-0000-4000-8000-000000000006",
        board_id: ids.board,
        list_id: ids.done,
        title: "Choose the application architecture",
        description: "Confirm React, Vite, Tailwind, Rust, Axum, PostgreSQL, and SQLx.",
        priority: "low",
        due_date: dateInDays(-2),
        position: 1,
        created_by: ids.currentUser,
        created_at: timestampDaysAgo(20, 9),
        updated_at: timestampDaysAgo(4, 16)
      },
      {
        id: "50000000-0000-4000-8000-000000000007",
        board_id: "30000000-0000-4000-8000-000000000002",
        list_id: "40000000-0000-4000-8000-000000000005",
        title: "Prepare the presentation walkthrough",
        description: "Shape a clear five-minute story: the team problem, a live board workflow, collaboration controls, and the release boundary.",
        priority: "high",
        labels: [{ id: "demo-label-present", name: "Presentation", color: "#8A78D6" }],
        checklist: [
          { id: "demo-check-present-1", title: "Confirm the demo account and sample workspace", is_done: true },
          { id: "demo-check-present-2", title: "Walk through a task from To do to Done", is_done: false },
          { id: "demo-check-present-3", title: "Prepare production-readiness disclosures", is_done: false }
        ],
        due_date: dateInDays(1),
        position: 1,
        created_by: ids.currentUser,
        created_at: timestampDaysAgo(2, 9),
        updated_at: timestampDaysAgo(1, 15)
      },
      {
        id: "50000000-0000-4000-8000-000000000008",
        board_id: "30000000-0000-4000-8000-000000000002",
        list_id: "40000000-0000-4000-8000-000000000006",
        title: "Validate the calendar and deadline planner",
        description: "Check upcoming tasks, milestones, attendee visibility, and timezone-aware event details.",
        priority: "medium",
        due_date: dateInDays(3),
        position: 1,
        created_by: ids.currentUser,
        created_at: timestampDaysAgo(5, 10),
        updated_at: timestampDaysAgo(1, 11)
      },
      {
        id: "50000000-0000-4000-8000-000000000009",
        board_id: "30000000-0000-4000-8000-000000000002",
        list_id: "40000000-0000-4000-8000-000000000008",
        title: "Finalize responsive visual design",
        description: "Review desktop and mobile navigation, accessible contrast, and the persistent light/dark theme.",
        priority: "low",
        due_date: dateInDays(-2),
        position: 1,
        created_by: ids.currentUser,
        created_at: timestampDaysAgo(12, 10),
        updated_at: timestampDaysAgo(2, 16)
      }
    ],
    task_assignees: [
      { task_id: "50000000-0000-4000-8000-000000000001", user_id: "20000000-0000-4000-8000-000000000003" },
      { task_id: "50000000-0000-4000-8000-000000000003", user_id: ids.currentUser },
      { task_id: "50000000-0000-4000-8000-000000000003", user_id: "20000000-0000-4000-8000-000000000002" },
      { task_id: "50000000-0000-4000-8000-000000000004", user_id: "20000000-0000-4000-8000-000000000004" },
      { task_id: "50000000-0000-4000-8000-000000000005", user_id: "20000000-0000-4000-8000-000000000002" },
      { task_id: "50000000-0000-4000-8000-000000000007", user_id: ids.currentUser },
      { task_id: "50000000-0000-4000-8000-000000000007", user_id: "20000000-0000-4000-8000-000000000002" },
      { task_id: "50000000-0000-4000-8000-000000000008", user_id: "20000000-0000-4000-8000-000000000003" },
      { task_id: "50000000-0000-4000-8000-000000000009", user_id: "20000000-0000-4000-8000-000000000004" }
    ],
    comments: [
      {
        id: "60000000-0000-4000-8000-000000000001",
        task_id: "50000000-0000-4000-8000-000000000005",
        author_id: "20000000-0000-4000-8000-000000000002",
        body: "The board and task relationships look consistent. I will check the invitation flow next.",
        created_at: timestampDaysAgo(1, 12)
      },
      {
        id: "60000000-0000-4000-8000-000000000002",
        task_id: "50000000-0000-4000-8000-000000000007",
        author_id: "20000000-0000-4000-8000-000000000003",
        body: "The walkthrough now covers the board flow and the release boundary. I will verify the sample data before the presentation.",
        created_at: timestampDaysAgo(1, 13)
      }
    ],
    activity_events: [
      {
        id: "70000000-0000-4000-8000-000000000001",
        board_id: ids.board,
        actor_id: "20000000-0000-4000-8000-000000000003",
        task_id: "50000000-0000-4000-8000-000000000005",
        event_type: "task_moved",
        description: "moved a task into In review",
        created_at: timestampDaysAgo(1, 14)
      },
      {
        id: "70000000-0000-4000-8000-000000000002",
        board_id: ids.board,
        actor_id: ids.currentUser,
        task_id: "50000000-0000-4000-8000-000000000003",
        event_type: "task_created",
        description: "created the responsive workspace shell task",
        created_at: timestampDaysAgo(2, 10)
      },
      {
        id: "70000000-0000-4000-8000-000000000003",
        board_id: ids.board,
        actor_id: "20000000-0000-4000-8000-000000000004",
        task_id: "50000000-0000-4000-8000-000000000005",
        event_type: "comment_added",
        description: "commented on the data model review",
        created_at: timestampDaysAgo(3, 16)
      },
      {
        id: "70000000-0000-4000-8000-000000000004",
        board_id: "30000000-0000-4000-8000-000000000002",
        actor_id: "20000000-0000-4000-8000-000000000003",
        task_id: "50000000-0000-4000-8000-000000000007",
        event_type: "comment_added",
        description: "commented on the presentation walkthrough",
        created_at: timestampDaysAgo(1, 13)
      },
      {
        id: "70000000-0000-4000-8000-000000000005",
        board_id: "30000000-0000-4000-8000-000000000002",
        actor_id: "20000000-0000-4000-8000-000000000004",
        task_id: "50000000-0000-4000-8000-000000000009",
        event_type: "task_moved",
        description: "completed the responsive visual design review",
        created_at: timestampDaysAgo(2, 16)
      }
    ]
  };
}

export function loadDemoData() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && Array.isArray(parsed.tasks) && Array.isArray(parsed.lists)) {
        return parsed;
      }
    }
  } catch (error) {
    console.warn("CampusForge demo data could not be loaded. Starting fresh.", error);
  }

  return createDemoData();
}
