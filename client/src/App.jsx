import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  BarChart3,
  ArrowRight,
  ArrowUpRight,
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  MailPlus,
  XCircle,
  CircleHelp,
  Clock3,
  Menu,
  Filter,
  FolderKanban,
  LayoutDashboard,
  ListTodo,
  LockKeyhole,
  FileText,
  MessageSquare,
  LogOut,
  MoreHorizontal,
  Plus,
  Pencil,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
  Zap
} from "lucide-react";
import AuthScreen from "./components/AuthScreen.jsx";
import ThemeToggle from "./components/ThemeToggle.jsx";
import {
  authApi, boardApi, clearStoredWorkspaceId, createWorkspaceSocket,
  getStoredWorkspaceId, setStoredWorkspaceId, setWorkspaceSocketBoard,
  workspaceApi, taskApi, listApi, invitationApi, notificationApi
} from "./lib/api.js";

// Keep high-churn page components from rerendering when the app shell changes.
function useStableEvent(callback) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;
  return useCallback((...args) => callbackRef.current(...args), []);
}

const projectPulseEnabled = import.meta.env.VITE_CAMPUSFORGE_PROJECT_PULSE_ENABLED === "true";
const aiAssistantEnabled = import.meta.env.VITE_CAMPUSFORGE_AI_ENABLED === "true";
import { buildOptimisticTaskMove } from "./lib/taskMove.js";
import { buildInvitationLink, parseInvitationToken } from "./lib/invitationLink.js";

const PENDING_INVITATION_SESSION_KEY = "campusforge-pending-invitation";

function readPendingInvitationToken() {
  const token = parseInvitationToken(window.location.search, window.location.hash);
  if (token) {
    try {
      window.sessionStorage.setItem(PENDING_INVITATION_SESSION_KEY, token);
    } catch {
      return token;
    }
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete("invite");
    const fragment = new URLSearchParams(cleanUrl.hash.replace(/^#/, ""));
    fragment.delete("invite");
    cleanUrl.hash = fragment.toString() ? "#" + fragment.toString() : "";
    window.history.replaceState({}, "", cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
  }
  try {
    return window.sessionStorage.getItem(PENDING_INVITATION_SESSION_KEY);
  } catch {
    return token;
  }
}

function clearPendingInvitationToken() {
  try { window.sessionStorage.removeItem(PENDING_INVITATION_SESSION_KEY); } catch {}
}
import { createDemoData, createId, loadDemoData, STORAGE_KEY } from "./data/demoData.js";

const lazyNamed = (loader, exportName) => lazy(() =>
  loader().then((module) => ({ default: module[exportName] }))
);
const BoardView = lazy(() => import("./components/BoardView.jsx"));
const AiAssistantPanel = lazy(() => import("./components/AiAssistantPanel.jsx"));
const ProjectPulseDashboard = lazy(() => import("./components/ProjectPulseDashboard.jsx"));
const TaskDialog = lazy(() => import("./components/TaskDialog.jsx"));
const ProjectDialog = lazy(() => import("./components/ProjectDialog.jsx"));
const HelpPage = lazy(() => import("./components/HelpPage.jsx"));
const CommandPalette = lazy(() => import("./components/CommandPalette.jsx"));
const DashboardOverview = lazyNamed(() => import("./components/WorkspaceViews.jsx"), "DashboardOverview");
const WorkspaceTimeline = lazyNamed(() => import("./components/WorkspaceViews.jsx"), "WorkspaceTimeline");
const WorkspaceReports = lazyNamed(() => import("./components/WorkspaceViews.jsx"), "WorkspaceReports");
const CalendarPage = lazyNamed(() => import("./components/WorkspaceFeatures.jsx"), "CalendarPage");
const NotificationsPage = lazyNamed(() => import("./components/WorkspaceFeatures.jsx"), "NotificationsPage");
const FilesPage = lazyNamed(() => import("./components/WorkspaceFeatures.jsx"), "FilesPage");
const SaveLockerPage = lazyNamed(() => import("./components/WorkspaceFeatures.jsx"), "SaveLockerPage");
const ChatAndMeetingsPage = lazyNamed(() => import("./components/ChatAndMeetingsPage.jsx"), "ChatAndMeetingsPage");

const navigation = [
  { id: "Overview", label: "Dashboard", icon: LayoutDashboard },
  { id: "Projects", label: "Projects", icon: FolderKanban },
  { id: "My Tasks", label: "My tasks", icon: ListTodo },
  { id: "Calendar", label: "Calendar", icon: CalendarDays },
  { id: "Notifications", label: "Notifications", icon: Bell },
  { id: "Files", label: "Files & docs", icon: FileText },
  { id: "Save Locker", label: "Save Locker", icon: LockKeyhole },
  { id: "Chat", label: "Chat & notes", icon: MessageSquare },
  { id: "Team", label: "Team", icon: Users },
  { id: "Activity", label: "Timeline", icon: Activity },
  { id: "Reports", label: "Analytics", icon: BarChart3 }
];

const demoNavigationIds = new Set(["Overview", "Projects", "Activity"]);
const isCompletedList = (list) => /^(done|complete|completed|closed|resolved)$/i.test((list?.name || "").trim());

function initials(name) {
  return (name || "U").split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

function formatDate(value, options = { month: "short", day: "numeric" }) {
  if (!value) return "No date";
  return new Intl.DateTimeFormat(undefined, options).format(new Date(value + "T00:00:00"));
}

function formatRelative(value) {
  const difference = Math.max(0, Date.now() - new Date(value).getTime());
  const minutes = Math.floor(difference / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + "h ago";
  return Math.floor(hours / 24) + "d ago";
}

function getListName(task, lists) {
  return lists.find((list) => list.id === task.list_id)?.name || "Unsorted";
}

function Avatar({ name, small = false }) {
  return <span className={"avatar" + (small ? " avatar-small" : "")} aria-label={name}>{initials(name)}</span>;
}

function EmptyState({ title, description, action, onAction }) {
  return (
    <div className="empty-state">
      <span className="empty-state-icon"><Sparkles size={20} /></span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action && <button className="secondary-button" type="button" onClick={onAction}>{action}</button>}
    </div>
  );
}

function MetricCard({ icon: Icon, tone, label, value, note }) {
  return (
    <article className="metric-card">
      <div className="metric-card-top">
        <span className={"metric-icon metric-" + tone}><Icon size={18} /></span>
        <span className="metric-note">{note}</span>
      </div>
      <strong className="metric-value">{value}</strong>
      <span className="metric-label">{label}</span>
    </article>
  );
}

function SectionHeading({ eyebrow, title, action, onAction }) {
  return (
    <div className="section-heading">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h2>{title}</h2>
      </div>
      {action && <button className="text-button" type="button" onClick={onAction}>{action} <ArrowUpRight size={15} /></button>}
    </div>
  );
}

function ActivityList({ events, users }) {
  if (!events.length) {
    return <p className="muted-copy">No activity yet. Changes to this board will appear here.</p>;
  }

  return (
    <div className="activity-list">
      {events.map((event) => {
        const actor = users.find((user) => user.id === event.actor_id);
        return (
          <article className="activity-item" key={event.id}>
            <Avatar name={actor?.full_name || "Member"} small />
            <div className="activity-copy">
              <p><strong>{actor?.full_name || "A team member"}</strong> {event.description}</p>
              <time>{formatRelative(event.created_at)}</time>
            </div>
          </article>
        );
      })}
    </div>
  );
}

function OverviewPage({ data, onOpenBoard, onOpenTask, onCreateTask, onNavigate }) {
  const doneListIds = data.lists.filter(isCompletedList).map((list) => list.id);
  const completed = data.tasks.filter((task) => doneListIds.includes(task.list_id)).length;
  const openTasks = data.tasks.length - completed;
  const today = new Date().toISOString().slice(0, 10);
  const nextWeek = new Date();
  nextWeek.setDate(nextWeek.getDate() + 7);
  const dueSoon = data.tasks.filter((task) =>
    task.due_date && task.due_date >= today &&
    task.due_date <= nextWeek.toISOString().slice(0, 10) &&
    !doneListIds.includes(task.list_id)
  ).length;
  const recentTasks = [...data.tasks]
    .filter((task) => !doneListIds.includes(task.list_id))
    .sort((a, b) => (a.due_date || "9999").localeCompare(b.due_date || "9999"))
    .slice(0, 4);
  const recentEvents = [...data.activity_events]
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 4);

  return (
    <div className="page-stack">
      <section className="welcome-panel">
        <div className="welcome-copy">
          <p className="eyebrow"><span className="eyebrow-sparkle"><Sparkles size={12} /></span> YOUR TEAM WORKSPACE</p>
          <h1>Good work starts with a clear plan.</h1>
          <p>Bring your team's projects, tasks, and conversations into one shared space.</p>
          <button className="primary-button" type="button" onClick={() => onCreateTask()}>
            <Plus size={17} /> Create a task
          </button>
        </div>
        <div className="welcome-visual" aria-hidden="true">
          <div className="welcome-orbit orbit-one" />
          <div className="welcome-orbit orbit-two" />
          <div className="welcome-glass-card">
            <div className="visual-card-top"><span /><span /><span /></div>
            <div className="visual-line line-long" />
            <div className="visual-line line-short" />
            <div className="visual-checks"><i><Check size={12} /></i><i><Check size={12} /></i><i /></div>
          </div>
          <span className="visual-spark visual-spark-one">✦</span>
          <span className="visual-spark visual-spark-two">✧</span>
        </div>
      </section>

      <section className="metrics-grid" aria-label="Workspace summary">
        <MetricCard icon={FolderKanban} tone="purple" label="Projects" value={data.boards.length} note="In this workspace" />
        <MetricCard icon={CheckCircle2} tone="green" label="Completed tasks" value={completed} note="Across all boards" />
        <MetricCard icon={Clock3} tone="orange" label="Open tasks" value={openTasks} note="Need attention" />
        <MetricCard icon={CalendarDays} tone="blue" label="Due this week" value={dueSoon} note="Next 7 days" />
      </section>

      <div className="overview-grid">
        <section className="surface-panel projects-panel">
          <SectionHeading eyebrow="YOUR WORK" title="Projects" action="View all" onAction={() => onNavigate("Projects")} />
          <div className="project-card-list">
            {data.boards.map((board, index) => {
              const boardTasks = data.tasks.filter((task) => task.board_id === board.id);
              const doneCount = boardTasks.filter((task) => doneListIds.includes(task.list_id)).length;
              const progress = boardTasks.length ? Math.round((doneCount / boardTasks.length) * 100) : 0;
              const tones = ["violet", "blue", "orange"];
              return (
                <button className="project-summary-card" type="button" key={board.id} onClick={() => onOpenBoard(board)}>
                  <span className={"project-summary-icon " + tones[index % tones.length]}><FolderKanban size={19} /></span>
                  <span className="project-summary-main">
                    <strong>{board.name}</strong>
                    <small>{board.description || "Team project board"}</small>
                    <span className="project-progress"><i style={{ width: progress + "%" }} /></span>
                  </span>
                  <span className="project-summary-meta"><strong>{progress}%</strong><small>{boardTasks.length} tasks</small></span>
                  <ArrowRight className="project-arrow" size={17} />
                </button>
              );
            })}
            {data.boards.length === 0 && <EmptyState title="No projects yet" description="Create a project board to start organizing your team's work." />}
          </div>
        </section>

        <section className="surface-panel due-panel">
          <SectionHeading eyebrow="KEEP MOVING" title="Upcoming tasks" action="View all" onAction={() => onNavigate("My Tasks")} />
          {recentTasks.length ? (
            <div className="upcoming-list">
              {recentTasks.map((task) => (
                <button className="upcoming-task" type="button" key={task.id} onClick={() => onOpenTask(task)}>
                  <span className={"upcoming-priority priority-" + task.priority} />
                  <span className="upcoming-task-copy">
                    <strong>{task.title}</strong>
                    <small>{getListName(task, data.lists)} · {task.due_date ? formatDate(task.due_date) : "No due date"}</small>
                  </span>
                  <ArrowUpRight size={15} />
                </button>
              ))}
            </div>
          ) : (
            <EmptyState title="All caught up" description="There are no open tasks right now." />
          )}
        </section>

        <section className="surface-panel activity-panel-home">
          <SectionHeading eyebrow="TEAM PULSE" title="Recent activity" action="See activity" onAction={() => onNavigate("Activity")} />
          <ActivityList events={recentEvents} users={data.users} />
        </section>
        <section className="quote-panel">
          <div className="quote-mark">“</div>
          <p>Great teams don't just get things done. They make progress visible.</p>
          <span>THE CAMPUSFORGE WAY</span>
          <div className="quote-decoration"><Zap size={48} /></div>
        </section>
      </div>
    </div>
  );
}

function MyTasksPage({ data, onOpenTask, search }) {
  const [filter, setFilter] = useState("all");
  const [boardFilter, setBoardFilter] = useState("");
  const [minEstimated, setMinEstimated] = useState("");
  const [maxEstimated, setMaxEstimated] = useState("");
  const [hasBlockers, setHasBlockers] = useState("");
  const [dueAfter, setDueAfter] = useState("");
  const [dueBefore, setDueBefore] = useState("");
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const filters = {
      assignee_id: data.current_user_id,
      board_id: boardFilter || undefined,
      priority: filter === "high" ? "high" : undefined,
      status: filter === "in progress" || filter === "done" ? filter : undefined,
      min_estimated_minutes: minEstimated || undefined,
      max_estimated_minutes: maxEstimated || undefined,
      has_blockers: hasBlockers === "" ? undefined : hasBlockers === "yes",
      due_after: dueAfter || undefined,
      due_before: dueBefore || undefined,
      q: search || undefined
    };
    setLoading(true);
    setError("");
    taskApi.search(filters)
      .then((rows) => { if (!cancelled) setTasks(rows || []); })
      .catch((requestError) => { if (!cancelled) setError(requestError.message || "Could not filter your tasks."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [data.current_user_id, boardFilter, filter, minEstimated, maxEstimated, hasBlockers, dueAfter, dueBefore, search]);

  return (
    <div className="page-stack">
      <div className="page-title-row">
        <div><p className="eyebrow">YOUR PERSONAL QUEUE</p><h1>My tasks</h1><p className="page-subtitle">Filter your assigned work by project, status, effort, blockers and due dates.</p></div>
        <span className="count-chip">{tasks.length} tasks</span>
      </div>
      <section className="surface-panel task-table-panel">
        <div className="filter-row">
          <div className="filter-label"><Filter size={15} /> Status / priority</div>
          <div className="filter-chips">
            {[
              ["all", "All tasks"],
              ["high", "High priority"],
              ["in progress", "In progress"],
              ["done", "Done"]
            ].map(([value, label]) => (
              <button key={value} type="button" className={"filter-chip" + (filter === value ? " selected" : "")} onClick={() => setFilter(value)}>{label}</button>
            ))}
          </div>
        </div>
        <div className="my-task-advanced-filters">
          <label>Project<select value={boardFilter} onChange={(event) => setBoardFilter(event.target.value)}><option value="">All projects</option>{data.boards.map((board) => <option key={board.id} value={board.id}>{board.name}</option>)}</select></label>
          <label>Min effort (minutes)<input type="number" min="1" max="100000" value={minEstimated} onChange={(event) => setMinEstimated(event.target.value)} placeholder="Any" /></label>
          <label>Max effort (minutes)<input type="number" min="1" max="100000" value={maxEstimated} onChange={(event) => setMaxEstimated(event.target.value)} placeholder="Any" /></label>
          <label>Dependencies<select value={hasBlockers} onChange={(event) => setHasBlockers(event.target.value)}><option value="">All tasks</option><option value="yes">Has blockers</option><option value="no">No blockers</option></select></label>
          <label>Due after<input type="date" value={dueAfter} onChange={(event) => setDueAfter(event.target.value)} /></label>
          <label>Due before<input type="date" value={dueBefore} min={dueAfter || undefined} onChange={(event) => setDueBefore(event.target.value)} /></label>
          <button className="secondary-button" type="button" onClick={() => { setBoardFilter(""); setMinEstimated(""); setMaxEstimated(""); setHasBlockers(""); setDueAfter(""); setDueBefore(""); setFilter("all"); }}>Clear filters</button>
        </div>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <div className="task-table">
          <div className="task-table-head"><span>Task</span><span>Project</span><span>Status</span><span>Due date</span><span>Priority</span></div>
          {loading ? <p className="muted-copy">Applying task filters…</p> : tasks.map((task) => {
            const board = data.boards.find((item) => item.id === task.board_id);
            return (
              <button className="task-table-row" type="button" key={task.id} onClick={() => onOpenTask(data.tasks.find((current) => current.id === task.id))}>
                <span className="task-table-title"><i className={"priority-dot priority-" + task.priority} /><strong>{task.title}</strong>{task.estimated_minutes ? <small>{task.estimated_minutes} min</small> : null}</span>
                <span className="table-muted">{board?.name || "Project"}</span>
                <span><span className="status-pill">{task.list_name}</span></span>
                <span className="table-muted">{task.due_date ? formatDate(task.due_date) : "Not set"}</span>
                <span className={"priority-text priority-" + task.priority}>{task.priority}</span>
              </button>
            );
          })}
          {!loading && tasks.length === 0 && <EmptyState title="No tasks found" description="Try a different filter or search term." />}
        </div>
      </section>
    </div>
  );
}

function TeamPage({ data, invitations, canManageInvites, canManageRoles, onInvite, onRevoke, onRoleChange }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [inviteLink, setInviteLink] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [editingRoleFor, setEditingRoleFor] = useState("");
  const [draftRole, setDraftRole] = useState("member");
  const [savingRoleFor, setSavingRoleFor] = useState("");
  const [roleError, setRoleError] = useState("");

  async function submitInvite(event) {
    event.preventDefault();
    if (!email.trim()) return;
    setSending(true);
    setInviteError("");
    setInviteLink("");
    setCopied(false);
    try {
      const link = await onInvite({ email: email.trim(), role });
      setInviteLink(link);
      setEmail("");
    } catch (error) {
      setInviteError(error.message || "Could not create invitation");
    } finally {
      setSending(false);
    }
  }

  async function copyInviteLink() {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
    } catch {
      setInviteError("Clipboard access is unavailable. Copy the invitation link from the field below.");
    }
  }

  function beginRoleEdit(user, membership) {
    setRoleError("");
    setEditingRoleFor(user.id);
    setDraftRole(membership?.role === "admin" ? "admin" : "member");
  }

  async function saveMemberRole(userId, currentRole) {
    if (draftRole === currentRole) {
      setEditingRoleFor("");
      return;
    }
    setSavingRoleFor(userId);
    setRoleError("");
    try {
      await onRoleChange(userId, draftRole);
      setEditingRoleFor("");
    } catch (error) {
      setRoleError(error.message || "Could not update the teammate's role.");
    } finally {
      setSavingRoleFor("");
    }
  }

  return (
    <div className="page-stack">
      <div className="page-title-row">
        <div><p className="eyebrow">YOUR PEOPLE</p><h1>Team members</h1><p className="page-subtitle">The people collaborating across this workspace.</p></div>
        <span className="count-chip">{data.users.length} members</span>
      </div>
      {canManageInvites && (
        <section className="surface-panel team-panel">
          <div className="team-panel-heading">
            <div><h2>Invite a teammate</h2><p>Send a secure, single-use link that expires in seven days.</p></div>
            <span className="role-badge"><MailPlus size={14} /> Invite</span>
          </div>
          <form className="task-form" onSubmit={submitInvite}>
            <div className="field-grid">
              <label className="field-group">
                <span>Teammate email</span>
                <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@college.edu" autoComplete="email" required />
              </label>
              <label className="field-group">
                <span>Workspace role</span>
                <select value={role} onChange={(event) => setRole(event.target.value)}>
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
              </label>
            </div>
            <div className="dialog-actions">
              <span className="muted-copy">The invite must be accepted through Google using this verified email address.</span>
              <button className="primary-button" type="submit" disabled={sending || !email.trim()}>{sending ? "Creating…" : "Create invite link"}</button>
            </div>
            {inviteError && <p className="auth-error" role="alert">{inviteError}</p>}
            {inviteLink && (
              <div className="settings-row">
                <div className="field-group" style={{ flex: 1, minWidth: 0 }}>
                  <span>Share this invitation link</span>
                  <input aria-label="Invitation link" readOnly value={inviteLink} onFocus={(event) => event.target.select()} />
                </div>
                <button className="secondary-button" type="button" onClick={copyInviteLink}><Copy size={15} /> {copied ? "Copied" : "Copy link"}</button>
              </div>
            )}
          </form>
        </section>
      )}
      {canManageInvites && (
        <section className="surface-panel team-panel">
          <div className="team-panel-heading"><div><h2>Pending invitations</h2><p>Links that have not yet been accepted.</p></div><span className="role-badge">{invitations.length} pending</span></div>
          {invitations.length ? (
            <div className="team-list">
              {invitations.map((invitation) => (
                <article className="team-member-row" key={invitation.id}>
                  <span className="avatar avatar-small"><MailPlus size={16} /></span>
                  <div className="team-member-copy"><strong>{invitation.email}</strong><span>Expires {new Date(invitation.expires_at).toLocaleDateString()}</span></div>
                  <span className="member-role">{invitation.role}</span>
                  <button className="secondary-button danger-outline" type="button" onClick={() => onRevoke(invitation.id)} aria-label={"Revoke invitation for " + invitation.email}><XCircle size={15} /> Revoke</button>
                </article>
              ))}
            </div>
          ) : <p className="muted-copy">No pending invitations.</p>}
        </section>
      )}
      <section className="surface-panel team-panel">
        <div className="team-panel-heading"><div><h2>Workspace members</h2><p>Member roles and profile details</p></div><span className="role-badge"><Users size={14} /> {data.users.length} active</span></div>
        <div className="team-list">
          {data.users.map((user) => {
            const membership = data.workspace_members.find((member) => member.user_id === user.id);
            return (
              <article className="team-member-row" key={user.id}>
                <Avatar name={user.full_name} />
                <div className="team-member-copy"><strong>{user.full_name}</strong><span>{user.email}</span></div>
                <div className="member-role-control">
                  {editingRoleFor === user.id ? (
                    <>
                      <select
                        className="member-role-select"
                        value={draftRole}
                        onChange={(event) => setDraftRole(event.target.value)}
                        aria-label={"Choose a role for " + user.full_name}
                        disabled={savingRoleFor === user.id}
                      >
                        <option value="member">Member</option>
                        <option value="admin">Admin</option>
                      </select>
                      <button
                        className="secondary-button member-role-save"
                        type="button"
                        onClick={() => saveMemberRole(user.id, membership?.role || "member")}
                        disabled={savingRoleFor === user.id}
                        aria-label={"Save role for " + user.full_name}
                      >
                        <Check size={14} /> {savingRoleFor === user.id ? "Saving…" : "Save"}
                      </button>
                      <button
                        className="icon-button member-role-cancel"
                        type="button"
                        onClick={() => setEditingRoleFor("")}
                        disabled={savingRoleFor === user.id}
                        aria-label={"Cancel role edit for " + user.full_name}
                      >
                        <X size={14} />
                      </button>
                    </>
                  ) : (
                    <>
                      <span className={"member-role " + (membership?.role === "owner" ? "role-owner" : "")}>{membership?.role || "member"}</span>
                      {canManageRoles && membership?.role !== "owner" && (
                        <button
                          className="icon-button member-role-edit"
                          type="button"
                          onClick={() => beginRoleEdit(user, membership)}
                          title={"Edit " + user.full_name + "'s role"}
                          aria-label={"Edit role for " + user.full_name}
                        >
                          <Pencil size={14} />
                        </button>
                      )}
                    </>
                  )}
                </div>
                <span className="member-status"><i /> Active</span>
              </article>
            );
          })}
        </div>
        {roleError && <p className="auth-error" role="alert">{roleError}</p>}
        <p className="demo-note">Workspace members and roles are loaded from the shared database.</p>
      </section>
    </div>
  );
}

function ActivityPage({ data }) {
  const events = [...data.activity_events].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  return (
    <div className="page-stack">
      <div className="page-title-row"><div><p className="eyebrow">WHAT'S HAPPENING</p><h1>Activity</h1><p className="page-subtitle">A timeline of the latest updates across your workspace.</p></div></div>
      <section className="surface-panel activity-page-panel">
        {events.length ? <ActivityList events={events} users={data.users} /> : <EmptyState title="No activity yet" description="New task and board updates will show up here." />}
      </section>
    </div>
  );
}

function ProjectsPage({ data, onOpenBoard, onCreateBoard, canManageProjects }) {
  return (
    <div className="page-stack">
      <div className="page-title-row"><div><p className="eyebrow">WORKSPACE LIBRARY</p><h1>Projects</h1><p className="page-subtitle">Choose a board to see its tasks and keep work moving.</p></div>{canManageProjects && <button className="primary-button" type="button" onClick={onCreateBoard}><Plus size={16} /> New project</button>}</div>
      <div className="projects-grid-page">
        {data.boards.map((board) => {
          const count = data.tasks.filter((task) => task.board_id === board.id).length;
          const members = data.board_members.filter((member) => member.board_id === board.id).length;
          return (
            <button className="project-large-card" type="button" key={board.id} onClick={() => onOpenBoard(board)}>
              <div className="project-large-top"><span className="project-summary-icon violet"><FolderKanban size={20} /></span><MoreHorizontal size={19} /></div>
              <h2>{board.name}</h2><p>{board.description}</p>
              <div className="project-large-meta"><span><ListTodo size={14} /> {count} tasks</span><span><Users size={14} /> {members} members</span></div>
              <span className="project-open-link">Open project <ArrowUpRight size={15} /></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function AppSidebar({
  activeView, activeBoardId, onNavigate, onOpenBoard, onCreateBoard, boards, currentUser,
  workspaces, currentWorkspaceId, onWorkspaceChange, workspaceName, activityCount, canManageProjects,
  onSignOut, demoMode = false
}) {
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const visibleNavigation = demoMode
    ? navigation.filter(({ id }) => demoNavigationIds.has(id))
    : navigation;

  return (
    <aside className="sidebar">
      <a className="brand" href="#" onClick={(event) => { event.preventDefault(); onNavigate("Overview"); }} aria-label="CampusForge Teams home">
        <span className="brand-mark"><img src="/campusforge-mark.svg" alt="" /></span>
        <span className="brand-name">CampusForge<small>TEAMS WORKSPACE</small></span>
      </a>
      <div className="workspace-switcher">
        <span className="workspace-avatar">{(workspaceName || "C").slice(0, 1).toUpperCase()}</span>
        <span className="workspace-switcher-copy"><strong>{workspaceName}</strong><small>Switch workspace</small></span>
        <select
          aria-label="Switch workspace"
          value={currentWorkspaceId || ""}
          onChange={(event) => onWorkspaceChange(event.target.value)}
          disabled={(workspaces || []).length < 2}
        >
          {(workspaces || []).map((workspace) => (
            <option key={workspace.id} value={workspace.id}>{workspace.name}</option>
          ))}
        </select>
      </div>
      <div className="sidebar-section-label">WORKSPACE</div>
      <nav className="sidebar-nav" aria-label="Main navigation">
        {visibleNavigation.map(({ id, label, icon: Icon }) => (
          <button className={"nav-item" + (activeView === id ? " active" : "")} key={id} onClick={() => onNavigate(id)} type="button" aria-current={activeView === id ? "page" : undefined}>
            <Icon size={18} /><span>{label}</span>{id === "Activity" && activityCount > 0 && <span className="nav-count">{Math.min(9, activityCount)}</span>}
          </button>
        ))}
      </nav>
      <div className="sidebar-section-row"><span className="sidebar-section-label">YOUR PROJECTS</span>{canManageProjects && <button className="sidebar-plus" type="button" onClick={onCreateBoard} aria-label="Create project">+</button>}</div>
      <div className="sidebar-projects">
        {boards.map((board, index) => (
          <button className={"sidebar-project" + (activeView === "Board" && activeBoardId === board.id ? " selected" : "")} key={board.id} onClick={() => onOpenBoard(board)} type="button" aria-current={activeView === "Board" && activeBoardId === board.id ? "page" : undefined}>
            <span className={"project-dot dot-color-" + index % 3} />{board.name}
          </button>
        ))}
      </div>
      <div className="sidebar-bottom">
        {!demoMode && <button className={"nav-item" + (activeView === "Help" ? " active" : "")} type="button" onClick={() => onNavigate("Help")}><CircleHelp size={18} /><span>Help & support</span></button>}
        {!demoMode && <button className={"nav-item" + (activeView === "Settings" ? " active" : "")} type="button" onClick={() => onNavigate("Settings")}><Settings size={18} /><span>Settings</span></button>}
        <div
          className="profile-menu-wrap"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setProfileMenuOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setProfileMenuOpen(false);
          }}
        >
          <button
            className={"profile-card" + (profileMenuOpen ? " is-open" : "")}
            type="button"
            aria-haspopup="menu"
            aria-expanded={profileMenuOpen}
            aria-label="Open account menu"
            onClick={() => setProfileMenuOpen((open) => !open)}
          >
            <Avatar name={currentUser?.full_name || "You"} />
            <span className="profile-copy">
              <strong>{currentUser?.full_name || "Workspace member"}</strong>
              <small>{demoMode ? "Local demo session" : "Signed-in account"}</small>
            </span>
            <MoreHorizontal size={18} aria-hidden="true" />
          </button>
          {profileMenuOpen && (
            <div className="profile-menu" role="menu" aria-label="Account menu">
              <div className="profile-menu-user">
                <strong>{currentUser?.full_name || "Workspace member"}</strong>
                <small>{currentUser?.email || "Signed-in account"}</small>
              </div>
              {!demoMode && <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false);
                  onNavigate("Settings");
                }}
              >
                <Settings size={15} /> Account settings
              </button>}
              <button
                className="profile-menu-signout"
                type="button"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false);
                  onSignOut();
                }}
              >
                <LogOut size={15} /> {demoMode ? "Exit demo" : "Sign out"}
              </button>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

function WorkspaceLoadingSkeleton() {
  return (
    <main className="workspace-bootstrap" aria-busy="true" role="status">
      <span className="workspace-bootstrap-sr-only">Opening your CampusForge workspace</span>
      <aside className="workspace-bootstrap-sidebar" aria-hidden="true">
        <div className="workspace-bootstrap-brand">
          <img src="/campusforge-mark.svg" alt="" />
          <span><strong>CampusForge</strong><small>TEAMS WORKSPACE</small></span>
        </div>
        <div className="workspace-bootstrap-switch">
          <i className="workspace-bootstrap-shimmer" />
          <span><i className="workspace-bootstrap-shimmer" /><i className="workspace-bootstrap-shimmer" /></span>
        </div>
        <span className="workspace-bootstrap-section-label">WORKSPACE</span>
        <div className="workspace-bootstrap-nav">
          {Array.from({ length: 8 }, (_, index) => (
            <span key={index}><i className="workspace-bootstrap-shimmer" /><i className="workspace-bootstrap-shimmer" /></span>
          ))}
        </div>
        <span className="workspace-bootstrap-section-label">YOUR PROJECTS</span>
        <div className="workspace-bootstrap-projects">
          {Array.from({ length: 3 }, (_, index) => <i key={index} className="workspace-bootstrap-shimmer" />)}
        </div>
        <div className="workspace-bootstrap-profile">
          <i className="workspace-bootstrap-shimmer" />
          <span><i className="workspace-bootstrap-shimmer" /><i className="workspace-bootstrap-shimmer" /></span>
        </div>
      </aside>
      <section className="workspace-bootstrap-main" aria-hidden="true">
        <header className="workspace-bootstrap-header">
          <i className="workspace-bootstrap-shimmer" />
          <div><i className="workspace-bootstrap-shimmer" /><i className="workspace-bootstrap-shimmer" /></div>
        </header>
        <div className="workspace-bootstrap-content">
          <div className="workspace-bootstrap-heading">
            <i className="workspace-bootstrap-shimmer" />
            <i className="workspace-bootstrap-shimmer" />
          </div>
          <div className="workspace-bootstrap-metrics">
            {Array.from({ length: 4 }, (_, index) => (
              <article key={index}>
                <i className="workspace-bootstrap-shimmer" />
                <i className="workspace-bootstrap-shimmer" />
                <i className="workspace-bootstrap-shimmer" />
              </article>
            ))}
          </div>
          <div className="workspace-bootstrap-panels">
            <article><i className="workspace-bootstrap-shimmer" /><i className="workspace-bootstrap-shimmer" /><i className="workspace-bootstrap-shimmer" /><i className="workspace-bootstrap-shimmer" /></article>
            <article><i className="workspace-bootstrap-shimmer" /><i className="workspace-bootstrap-shimmer" /><i className="workspace-bootstrap-shimmer" /><i className="workspace-bootstrap-shimmer" /></article>
          </div>
        </div>
      </section>
    </main>
  );
}

export default function App() {
  const hasOAuthError = new URLSearchParams(window.location.search).has("oauth_error");
  const isPasswordRecoveryRoute = ["/forgot-password", "/reset-password"].includes(window.location.pathname);
  const [isAuthenticated, setIsAuthenticated] = useState(() => !hasOAuthError && !isPasswordRecoveryRoute);
  const [data, setData] = useState(null);
  const [invitations, setInvitations] = useState([]);
  const [loading, setLoading] = useState(() => !hasOAuthError && !isPasswordRecoveryRoute);
  const [loadError, setLoadError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [activeView, setActiveView] = useState("Overview");
  const [activeBoardId, setActiveBoardId] = useState("");
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [taskDialogReady, setTaskDialogReady] = useState(false);
  const [boardDialogOpen, setBoardDialogOpen] = useState(false);
  const [projectDialogReady, setProjectDialogReady] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [aiAssistantOpen, setAiAssistantOpen] = useState(false);
  const [projectPulseOpen, setProjectPulseOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState(null);
  const [defaultListId, setDefaultListId] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [logoutError, setLogoutError] = useState("");
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [realtimeVersion, setRealtimeVersion] = useState(0);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const workspaceGeneration = useRef(0);
  const workspaceShellActive = isAuthenticated && Boolean(data);

  useEffect(() => {
    if (!workspaceShellActive) {
      setMobileMenuOpen(false);
      setCommandPaletteOpen(false);
    }
  }, [workspaceShellActive]);

  useEffect(() => {
    function handleGlobalShortcut(event) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && isAuthenticated && !demoMode) {
        if (projectPulseOpen || aiAssistantOpen) return;
        event.preventDefault();
        setMobileMenuOpen(false);
        setCommandPaletteOpen((open) => !open);
      }
      if (event.key === "Escape") setCommandPaletteOpen(false);
    }
    window.addEventListener("keydown", handleGlobalShortcut);
    return () => window.removeEventListener("keydown", handleGlobalShortcut);
  }, [isAuthenticated, demoMode, projectPulseOpen, aiAssistantOpen]);

  useEffect(() => {
    if (!mobileMenuOpen || !workspaceShellActive) return undefined;

    const desktopBreakpoint = window.matchMedia?.("(min-width: 761px)");
    if (desktopBreakpoint?.matches) {
      setMobileMenuOpen(false);
      return undefined;
    }
    const closeWhenDesktop = (event) => {
      if (event.matches) setMobileMenuOpen(false);
    };
    if (desktopBreakpoint?.addEventListener) {
      desktopBreakpoint.addEventListener("change", closeWhenDesktop);
    } else {
      desktopBreakpoint?.addListener?.(closeWhenDesktop);
    }

    const previousBodyOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    const panel = document.getElementById("mobile-navigation-dialog");
    const getFocusable = () => Array.from(panel?.querySelectorAll(
      'button:not([disabled]), select:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
    ) || []);
    const initialTargets = getFocusable();
    if (initialTargets.length) initialTargets[0].focus();

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileMenuOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const items = getFocusable();
      if (!items.length) {
        event.preventDefault();
        panel?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !panel?.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !panel?.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      window.removeEventListener("keydown", handleKeyDown, true);
      if (desktopBreakpoint?.removeEventListener) {
        desktopBreakpoint.removeEventListener("change", closeWhenDesktop);
      } else {
        desktopBreakpoint?.removeListener?.(closeWhenDesktop);
      }
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected && previousFocus.getClientRects().length) {
        previousFocus.focus();
      }
    };
  }, [mobileMenuOpen, workspaceShellActive]);

  useEffect(() => {
    if (demoMode) {
      setLoading(false);
      return undefined;
    }
    if (!isAuthenticated) {
      setData(null);
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    const requestGeneration = workspaceGeneration.current;
    setLoading(true);
    setLoadError("");
    const pendingInvite = readPendingInvitationToken();
    const workspaceRequest = pendingInvite
      ? invitationApi.accept(pendingInvite).then(() => {
          clearPendingInvitationToken();
          setAuthNotice("");
          setNotice("You joined the invited workspace");
          return workspaceApi.get(null);
        })
      : workspaceApi.get(getStoredWorkspaceId());

    workspaceRequest
      .then((workspace) => {
        if (cancelled || requestGeneration !== workspaceGeneration.current) return;
        setStoredWorkspaceId(workspace.current_workspace_id);
        setData(workspace);
        setActiveBoardId((current) =>
          workspace.boards.some((board) => board.id === current)
            ? current
            : (workspace.boards[0]?.id || "")
        );
      })
      .catch((error) => {
        if (cancelled) return;
        if (error.status === 401) {
          clearStoredWorkspaceId();
          if (pendingInvite) {
            setAuthNotice("This invitation must be accepted with Google using the same verified email address it was sent to.");
          }
          setIsAuthenticated(false);
          setData(null);
        } else if (error.status === 403 && /google|invitation/i.test(error.message || "") && pendingInvite) {
          setAuthNotice(error.message || "Sign in with Google using the email address the invitation was sent to.");
          setIsAuthenticated(false);
          setData(null);
        } else {
          if (error.status === 404 && pendingInvite) clearPendingInvitationToken();
          if (error.status === 403 && getStoredWorkspaceId()) {
            clearStoredWorkspaceId();
            return workspaceApi.get(null).then((workspace) => {
              if (cancelled || requestGeneration !== workspaceGeneration.current) return;
              setStoredWorkspaceId(workspace.current_workspace_id);
              setData(workspace);
              setActiveBoardId(workspace.boards[0]?.id || "");
            }).catch((fallbackError) => {
              if (!cancelled && requestGeneration === workspaceGeneration.current) setLoadError(fallbackError.message || "Unable to load an accessible workspace.");
            });
          } else setLoadError(error.message || "Unable to load your workspace.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, demoMode]);

  useEffect(() => {
    if (demoMode || !isAuthenticated || !data?.current_workspace_id) return undefined;

    let stopped = false;
    let retryTimer = null;
    let refreshTimer = null;
    let socket = null;
    let attempts = 0;

    function connect() {
      if (stopped) return;
      try {
        socket = createWorkspaceSocket();
      } catch (error) {
        setNotice("Live updates are temporarily unavailable");
        retryTimer = window.setTimeout(connect, 5000);
        return;
      }

      socket.addEventListener("open", () => {
        attempts = 0;
        if (!stopped) setRealtimeConnected(true);
      });

      socket.addEventListener("message", (message) => {
        try {
          const payload = JSON.parse(message.data);
          if (payload.type === "error" && /session.*(invalid|expired)|sign in again/i.test(payload.error || "")) {
            clearStoredWorkspaceId();
            setIsAuthenticated(false);
            setData(null);
            return;
          }
          if (payload.type === "workspace_event" && [
            "typing_indicator", "presence_joined", "presence_left",
            "card_editing_started", "card_editing_stopped"
          ].includes(payload.event?.event_type)) {
            return;
          }
          if (payload.type === "workspace_event" || payload.type === "refresh_required") {
            // Coalesce bursts of board/chat/presence events into one snapshot read.
            if (refreshTimer) window.clearTimeout(refreshTimer);
            refreshTimer = window.setTimeout(() => {
              refreshTimer = null;
              if (stopped) return;
              setRealtimeVersion((version) => version + 1);
              notificationApi.list()
                .then((result) => { if (!stopped) setUnreadNotifications(result.unread_count || 0); })
                .catch(() => {});
              const requestGeneration = workspaceGeneration.current;
              const requestedWorkspaceId = data?.current_workspace_id;
              if (!requestedWorkspaceId) return;
              workspaceApi.get(requestedWorkspaceId)
                .then((snapshot) => {
                  if (!stopped && requestGeneration === workspaceGeneration.current && snapshot.current_workspace_id === requestedWorkspaceId) {
                    setStoredWorkspaceId(snapshot.current_workspace_id);
                    setData(snapshot);
                    setActiveBoardId((current) => snapshot.boards.some((board) => board.id === current) ? current : (snapshot.boards[0]?.id || ""));
                  }
                })
                .catch((error) => {
                  if (error.status === 401 && !stopped) {
                    clearStoredWorkspaceId();
                    setIsAuthenticated(false);
                    setData(null);
                  }
                });
            }, 180);
          }
        } catch {
          // Ignore malformed messages and keep the session alive.
        }
      });

      socket.addEventListener("close", () => {
        if (!stopped) setRealtimeConnected(false);
        if (stopped) return;
        attempts += 1;
        const delay = Math.min(30000, 1000 * (2 ** Math.min(attempts, 5)));
        retryTimer = window.setTimeout(connect, delay);
      });

      socket.addEventListener("error", () => {
        socket?.close();
      });
    }

    connect();
    return () => {
      stopped = true;
      setRealtimeConnected(false);
      if (retryTimer) window.clearTimeout(retryTimer);
      if (refreshTimer) window.clearTimeout(refreshTimer);
      socket?.close();
    };
  }, [isAuthenticated, data?.current_workspace_id]);

  useEffect(() => {
    if (demoMode || !isAuthenticated || !data) {
      setInvitations([]);
      return undefined;
    }
    const membership = data.workspace_members.find((member) => member.user_id === data.current_user_id);
    if (membership?.role !== "owner" && membership?.role !== "admin") {
      setInvitations([]);
      return undefined;
    }
    let cancelled = false;
    invitationApi.list()
      .then((items) => { if (!cancelled) setInvitations(items); })
      .catch((error) => {
        if (!cancelled) setNotice(error.message || "Could not load invitations");
      });
    return () => { cancelled = true; };
  }, [isAuthenticated, data]);

  useEffect(() => {
    if (demoMode || !isAuthenticated) {
      setUnreadNotifications(0);
      return undefined;
    }
    let cancelled = false;
    notificationApi.list()
      .then((result) => { if (!cancelled) setUnreadNotifications(result.unread_count || 0); })
      .catch(() => { if (!cancelled) setUnreadNotifications(0); });
    return () => { cancelled = true; };
  }, [isAuthenticated, activeView]);

  useEffect(() => {
    if (!notice) return undefined;
    const timeout = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const currentUser = data?.users.find((user) => user.id === data.current_user_id);
  const currentRole = data?.workspace_members.find((member) => member.user_id === data.current_user_id)?.role;
  const canManageWorkspace = currentRole === "owner" || currentRole === "admin";
  const workspaceName = data?.workspaces?.find((workspace) => workspace.id === data.current_workspace_id)?.name || "CampusForge";
  const activeBoard = data?.boards.find((board) => board.id === activeBoardId) || data?.boards[0];

  useEffect(() => {
    if (demoMode || !isAuthenticated || !data?.current_workspace_id) return;
    setWorkspaceSocketBoard(activeView === "Board" ? activeBoard?.id || null : null);
  }, [isAuthenticated, demoMode, data?.current_workspace_id, activeView, activeBoard?.id]);

  useEffect(() => {
    if (!demoMode || !data) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (error) {
      console.warn("CampusForge demo changes could not be saved locally.", error);
    }
  }, [demoMode, data]);

  const activeLists = useMemo(() => (data?.lists || [])
    .filter((list) => list.board_id === activeBoard?.id)
    .sort((a, b) => a.position - b.position), [data?.lists, activeBoard?.id]);
  const boardTasks = useMemo(() => (data?.tasks || [])
    .filter((task) => task.board_id === activeBoard?.id), [data?.tasks, activeBoard?.id]);
  const editingTask = data?.tasks.find((task) => task.id === editingTaskId) || null;
  const editingAssignees = useMemo(() => editingTask
    ? (data?.task_assignees || []).filter((item) => item.task_id === editingTask.id).map((item) => item.user_id)
    : [], [data?.task_assignees, editingTask?.id]);

  const filteredBoardTasks = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return boardTasks;
    return boardTasks.filter((task) => (task.title + " " + task.description).toLowerCase().includes(query));
  }, [boardTasks, search]);

  async function refreshWorkspace() {
    if (demoMode) return data;
    const requestGeneration = workspaceGeneration.current;
    const requestedWorkspaceId = data?.current_workspace_id || getStoredWorkspaceId();
    const workspace = await workspaceApi.get(requestedWorkspaceId);
    if (requestGeneration !== workspaceGeneration.current || workspace.current_workspace_id !== requestedWorkspaceId) return workspace;
    setData(workspace);
    if (!workspace.boards.some((board) => board.id === activeBoardId)) {
      setActiveBoardId(workspace.boards[0]?.id || "");
    }
    return workspace;
  }

  async function switchWorkspace(workspaceId) {
    if (!workspaceId || workspaceId === data?.current_workspace_id) return;
    if (demoMode) {
      setData((current) => current ? { ...current, current_workspace_id: workspaceId } : current);
      setNotice("Workspace switched");
      return;
    }
    const requestGeneration = ++workspaceGeneration.current;
    setLoading(true);
    try {
      const workspace = await workspaceApi.get(workspaceId);
      if (requestGeneration !== workspaceGeneration.current) return;
      setStoredWorkspaceId(workspace.current_workspace_id);
      setData(workspace);
      setActiveBoardId(workspace.boards[0]?.id || "");
      setActiveView("Overview");
      setMobileMenuOpen(false);
      setRealtimeVersion((version) => version + 1);
      setNotice("Workspace switched");
    } catch (error) {
      setNotice(error.message || "Could not switch workspace");
    } finally {
      if (requestGeneration === workspaceGeneration.current) setLoading(false);
    }
  }

  function handleAuthenticated() {
    setDemoMode(false);
    setLoading(true);
    setIsAuthenticated(true);
    setActiveView("Overview");
    setLoadError("");
    setAuthNotice("");
  }

  async function logout() {
    if (isLoggingOut) return;
    if (demoMode) {
      setDemoMode(false);
      setIsAuthenticated(false);
      setData(null);
      setActiveView("Overview");
      setActiveBoardId("");
      setNotice("");
      return;
    }

    setIsLoggingOut(true);
    setLogoutError("");
    try {
      // The server must confirm that it cleared the HttpOnly cookie before
      // the UI reports a signed-out state.
      await authApi.logout();
      clearStoredWorkspaceId();
      setIsAuthenticated(false);
      setData(null);
      setActiveView("Overview");
      setActiveBoardId("");
      setNotice("");
    } catch (error) {
      // Keep the current workspace visible: the HttpOnly cookie may still be valid.
      setLogoutError(
        "Sign-out failed. Your session is still active. Please retry. " +
        (error.message || "Check your connection and try again.")
      );
    } finally {
      setIsLoggingOut(false);
    }
  }

  function startDemo() {
    const sample = loadDemoData() || createDemoData();
    setDemoMode(true);
    setIsAuthenticated(true);
    setData(sample);
    setActiveBoardId(sample.boards[0]?.id || "");
    setActiveView("Board");
    setSearch("");
    setLoadError("");
    setLoading(false);
    setNotice("You're in the interactive demo. Changes stay in this browser.");
  }

  function openBoard(board) {
    if (!board) return;
    setActiveBoardId(board.id);
    setActiveView("Board");
    setSearch("");
    setMobileMenuOpen(false);
  }

  function navigate(view) {
    if (demoMode && !demoNavigationIds.has(view)) return;
    setActiveView(view);
    setSearch("");
    setMobileMenuOpen(false);
  }

  function searchWorkspaceTasks(query) {
    if (demoMode) return;
    setSearch(query);
    setActiveView("My Tasks");
    setMobileMenuOpen(false);
  }

  function openNewBoard() {
    setProjectDialogReady(true);
    setBoardDialogOpen(true);
    setMobileMenuOpen(false);
  }

  async function saveBoard(values) {
    try {
      if (demoMode) {
        const board = { id: createId(), workspace_id: data.current_workspace_id, name: values.name, description: values.description || "", visibility: values.visibility || "workspace", created_by: data.current_user_id, created_at: new Date().toISOString() };
        const firstList = { id: createId(), board_id: board.id, name: "To do", position: 1 };
        setData((current) => ({ ...current, boards: [...current.boards, board], lists: [...current.lists, firstList] }));
        setBoardDialogOpen(false);
        openBoard(board);
        setNotice("Demo project created");
        return;
      }
      await boardApi.create(values, data.current_workspace_id);
      const workspace = await refreshWorkspace();
      const newestBoard = [...workspace.boards].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
      setBoardDialogOpen(false);
      if (newestBoard) openBoard(newestBoard);
      setNotice("Project created");
    } catch (error) {
      setNotice(error.message || "Could not create project");
      throw error;
    }
  }

  async function createList() {
    if (!activeBoard) return;
    const name = window.prompt("Name this column");
    if (name === null || !name.trim()) return;
    try {
      if (demoMode) {
        setData((current) => ({ ...current, lists: [...current.lists, { id: createId(), board_id: activeBoard.id, name: name.trim(), position: current.lists.filter((row) => row.board_id === activeBoard.id).length + 1 }] }));
      } else {
        await listApi.create(activeBoard.id, name.trim());
        await refreshWorkspace();
      }
      setNotice("Column created");
    } catch (error) {
      setNotice(error.message || "Could not create column");
    }
  }

  async function renameList(list) {
    const name = window.prompt("Rename column", list.name);
    if (name === null || !name.trim() || name.trim() === list.name) return;
    try {
      if (demoMode) {
        setData((current) => ({ ...current, lists: current.lists.map((row) => row.id === list.id ? { ...row, name: name.trim() } : row) }));
      } else {
        await listApi.update(list.id, name.trim());
        await refreshWorkspace();
      }
      setNotice("Column renamed");
    } catch (error) {
      setNotice(error.message || "Could not rename column");
    }
  }

  async function deleteList(list) {
    if ((data?.tasks || []).some((task) => task.list_id === list.id)) {
      setNotice("Move or remove every card before deleting this list.");
      return;
    }
    if (!window.confirm("Delete the empty column \"" + list.name + "\"? Columns must be empty before they can be deleted.")) return;
    try {
      if (demoMode) {
        setData((current) => ({ ...current, lists: current.lists.filter((row) => row.id !== list.id) }));
      } else {
        await listApi.remove(list.id);
        await refreshWorkspace();
      }
      setNotice("Column deleted");
    } catch (error) {
      setNotice(error.message || "Could not delete column");
    }
  }

  async function createInvitation(values) {
    const invitation = await invitationApi.create(values);
    setInvitations((current) => [
      { id: invitation.id, email: invitation.email, role: invitation.role, expires_at: invitation.expires_at },
      ...current.filter((item) => item.id !== invitation.id)
    ]);
    setNotice(invitation.email_sent
      ? "Invitation email sent"
      : "Invitation link created — copy and share it manually");
    return buildInvitationLink(window.location.origin, invitation.token);
  }

  async function revokeInvitation(invitationId) {
    try {
      await invitationApi.revoke(invitationId);
      setInvitations((current) => current.filter((item) => item.id !== invitationId));
      setNotice("Invitation revoked");
    } catch (error) {
      setNotice(error.message || "Could not revoke invitation");
    }
  }

  function openNewTask(listId = activeLists[0]?.id) {
    setTaskDialogReady(true);
    setEditingTaskId(null);
    setDefaultListId(listId || activeLists[0]?.id || "");
    setDialogOpen(true);
  }

  function openTask(task) {
    setTaskDialogReady(true);
    setEditingTaskId(task.id);
    setDefaultListId(task.list_id);
    setDialogOpen(true);
  }

  function closeDialog() {
    setDialogOpen(false);
    setEditingTaskId(null);
  }

  async function saveTask(values) {
    try {
      if (demoMode) {
        const timestamp = new Date().toISOString();
        const nextTask = editingTask
          ? { ...editingTask, ...values, updated_at: timestamp, assignee_id: undefined }
          : { id: createId(), board_id: activeBoard?.id, list_id: values.list_id, title: values.title, description: values.description, priority: values.priority, due_date: values.due_date, estimated_minutes: values.estimated_minutes, checklist: [], labels: [], position: data.tasks.filter((item) => item.list_id === values.list_id).length + 1, created_by: data.current_user_id, created_at: timestamp, updated_at: timestamp };
        setData((current) => {
          const taskAssignees = (current.task_assignees || []).filter((row) => row.task_id !== nextTask.id);
          if (values.assignee_id) taskAssignees.push({ task_id: nextTask.id, user_id: values.assignee_id });
          return {
            ...current,
            tasks: editingTask ? current.tasks.map((item) => item.id === nextTask.id ? nextTask : item) : [...current.tasks, nextTask],
            task_assignees: taskAssignees
          };
        });
        setNotice(editingTask ? "Demo card updated" : "Demo card created");
        closeDialog();
        return;
      }
      if (editingTask) {
        await taskApi.update(editingTask.id, values);
        setNotice("Task updated");
      } else {
        await taskApi.create(values);
        setNotice("Task created");
      }
      await refreshWorkspace();
      closeDialog();
    } catch (error) {
      setNotice(error.message || "Could not save task");
    }
  }

  async function deleteTask(taskId) {
    try {
      if (demoMode) {
        setData((current) => ({
          ...current,
          tasks: current.tasks.filter((item) => item.id !== taskId),
          task_assignees: (current.task_assignees || []).filter((item) => item.task_id !== taskId),
          comments: (current.comments || []).filter((item) => item.task_id !== taskId)
        }));
        closeDialog();
        setNotice("Demo card deleted");
        return;
      }
      await taskApi.remove(taskId);
      await refreshWorkspace();
      closeDialog();
      setNotice("Task deleted");
    } catch (error) {
      setNotice(error.message || "Could not delete task");
    }
  }

  async function addComment(taskId, body, parentCommentId = null) {
    try {
      if (demoMode) {
        setData((current) => ({
          ...current,
          comments: [...(current.comments || []), { id: createId(), task_id: taskId, author_id: current.current_user_id, parent_comment_id: parentCommentId, body, created_at: new Date().toISOString() }]
        }));
        setNotice("Demo comment added");
        return;
      }
      await taskApi.addComment(taskId, body, parentCommentId);
      await refreshWorkspace();
      setNotice("Comment added");
    } catch (error) {
      setNotice(error.message || "Could not add comment");
    }
  }

  function updateDemoTask(taskId, updates) {
    if (!demoMode) return;
    setData((current) => ({
      ...current,
      tasks: current.tasks.map((task) => task.id === taskId ? { ...task, ...updates, updated_at: new Date().toISOString() } : task)
    }));
  }

  async function quickAddTask(listId, title) {
    if (!listId || !title.trim()) return;
    if (demoMode) {
      const timestamp = new Date().toISOString();
      const task = { id: createId(), board_id: activeBoard?.id, list_id: listId, title: title.trim(), description: "", priority: "medium", due_date: null, position: data.tasks.filter((item) => item.list_id === listId).length + 1, created_by: data.current_user_id, created_at: timestamp, updated_at: timestamp };
      setData((current) => ({ ...current, tasks: [...current.tasks, task] }));
      setNotice("Demo card added");
      return;
    }
    try {
      await taskApi.create({ list_id: listId, title: title.trim(), description: "", priority: "medium", due_date: null });
      await refreshWorkspace();
    } catch (error) {
      setNotice(error.message || "Could not add card");
      throw error;
    }
  }

  async function moveTask(taskId, destinationListId, overId) {
    if (!data?.tasks || !destinationListId) return;
    if (demoMode) {
      const nextMove = buildOptimisticTaskMove(data.tasks, taskId, destinationListId, overId);
      if (nextMove) setData((current) => ({ ...current, tasks: nextMove.tasks }));
      return;
    }

    const previousTasks = data.tasks;
    const optimisticMove = buildOptimisticTaskMove(
      previousTasks,
      taskId,
      destinationListId,
      overId
    );
    if (!optimisticMove) return;

    const workspaceId = data.current_workspace_id;
    const requestGeneration = workspaceGeneration.current;

    // Render the new column and order before waiting for the API response.
    setData((current) => current && current.current_workspace_id === workspaceId
      ? { ...current, tasks: optimisticMove.tasks }
      : current
    );

    try {
      await taskApi.move(taskId, destinationListId, optimisticMove.orderedTaskIds);
      setNotice("Task moved");

      // Reconcile server timestamps and positions without treating a refresh
      // failure as a failed move (the write has already succeeded).
      workspaceApi.get(workspaceId)
        .then((workspace) => {
          if (
            requestGeneration === workspaceGeneration.current &&
            workspace.current_workspace_id === workspaceId
          ) {
            setData((current) => current && current.current_workspace_id === workspaceId
              ? workspace
              : current
            );
          }
        })
        .catch(() => {
          // The optimistic state remains accurate; live sync can reconcile later.
        });
    } catch (error) {
      // The write failed, so restore the exact pre-drop task ordering.
      setData((current) => current && current.current_workspace_id === workspaceId
        ? { ...current, tasks: previousTasks }
        : current
      );
      setNotice(
        "Move failed — card position restored. " +
        (error.message || "Please try again.")
      );
    }
  }

  // Stable callback identities let memoized board columns/cards skip shell-only renders.
  const stableOpenTask = useStableEvent(openTask);
  const stableOpenNewTask = useStableEvent(openNewTask);
  const stableQuickAddTask = useStableEvent(quickAddTask);
  const stableMoveTask = useStableEvent(moveTask);
  const stableCreateList = useStableEvent(createList);
  const stableRenameList = useStableEvent(renameList);
  const stableDeleteList = useStableEvent(deleteList);

  async function retryWorkspaceLoad() {
    setLoading(true);
    setLoadError("");
    try {
      await refreshWorkspace();
    } catch (error) {
      setLoadError(error.message || "Unable to load your workspace.");
    } finally {
      setLoading(false);
    }
  }

  function renderPage() {
    switch (activeView) {
      case "Board":
        return activeBoard ? (
          <BoardView
            board={activeBoard}
            lists={activeLists}
            tasks={filteredBoardTasks}
            users={data.users}
            taskAssignees={data.task_assignees}
            onOpenTask={stableOpenTask}
            onAddTask={stableOpenNewTask}
            onQuickAddTask={stableQuickAddTask}
            onMoveTask={stableMoveTask}
            onCreateList={stableCreateList}
            onRenameList={stableRenameList}
            onDeleteList={stableDeleteList}
            canManageLists={canManageWorkspace}
            currentUserId={data.current_user_id}
            realtimeConnected={!demoMode && realtimeConnected}
            demoMode={demoMode}
          />
        ) : <EmptyState title="No project selected" description="Choose a project from the sidebar." />;
      case "My Tasks":
        return <MyTasksPage data={data} onOpenTask={openTask} search={search} />;
      case "Team": {
        const memberRole = data.workspace_members.find((member) => member.user_id === data.current_user_id)?.role;
        const canManageInvites = memberRole === "owner" || memberRole === "admin";
        const canManageRoles = memberRole === "owner";
        return (
          <TeamPage
            data={data}
            invitations={invitations}
            canManageInvites={canManageInvites}
            canManageRoles={canManageRoles}
            onInvite={createInvitation}
            onRevoke={revokeInvitation}
            onRoleChange={async (userId, role) => {
              await invitationApi.updateMemberRole(userId, role);
              await refreshWorkspace();
              setNotice("Teammate role updated");
            }}
          />
        );
      }
      case "Calendar":
        return <CalendarPage data={data} onOpenTask={openTask} realtimeVersion={realtimeVersion} />;
      case "Notifications":
        return <NotificationsPage realtimeVersion={realtimeVersion} onChanged={() => notificationApi.list().then((result) => setUnreadNotifications(result.unread_count || 0)).catch(() => {})} />;
      case "Files":
        return <FilesPage data={data} realtimeVersion={realtimeVersion} />;
      case "Save Locker":
        return <SaveLockerPage data={data} />;
      case "Chat":
        return <ChatAndMeetingsPage data={data} realtimeVersion={realtimeVersion} />;
      case "Activity":
        return <WorkspaceTimeline data={data} />;
      case "Reports":
        return <WorkspaceReports data={data} realtimeVersion={realtimeVersion} />;
      case "Projects":
        return <ProjectsPage data={data} onOpenBoard={openBoard} onCreateBoard={openNewBoard} canManageProjects={canManageWorkspace} />;
      case "Settings":
        return (
          <div className="page-stack">
            <div className="page-title-row"><div><p className="eyebrow">ACCOUNT & PREFERENCES</p><h1>Settings</h1><p className="page-subtitle">Manage your signed-in account and workspace session.</p></div></div>
            <section className="surface-panel settings-panel">
              <div className="settings-row"><div><strong>Signed-in account</strong><p>{currentUser?.full_name || "Workspace member"} · {currentUser?.email || ""}</p></div><span className="connection-badge"><i /> Authenticated</span></div>
              <div className="settings-row"><div><strong>Workspace data</strong><p>Boards, tasks, assignments, comments, and activity are loaded from the CampusForge API and saved in PostgreSQL.</p></div><span className="connection-badge"><i /> Connected</span></div>
              <div className="settings-row">
                <div>
                  <strong>Session</strong>
                  <p>Sign out on this device. Your saved workspace data remains on the server.</p>
                  {logoutError && <p className="auth-error logout-error" role="alert">{logoutError}</p>}
                </div>
                <button
                  className="secondary-button danger-outline"
                  type="button"
                  onClick={logout}
                  disabled={isLoggingOut}
                >
                  <LogOut size={15} /> {isLoggingOut ? "Signing out..." : logoutError ? "Retry sign out" : "Sign out"}
                </button>
              </div>
            </section>
          </div>
        );
      case "Help":
        return <HelpPage onNavigate={navigate} />;
      case "Overview":
      default:
        return (
          <DashboardOverview
            data={data}
            currentUser={currentUser}
            onOpenBoard={openBoard}
            onOpenTask={openTask}
            onCreateTask={() => openNewTask()}
            onNavigate={navigate}
            demoMode={demoMode}
          />
        );
    }
  }

  if (hasOAuthError && !isAuthenticated) {
    return <AuthScreen onAuthenticated={handleAuthenticated} onTryDemo={startDemo} notice={authNotice} />;
  }

  // Keep the workspace shell in view during account bootstrap instead of
  // replacing the entire app with a blocking centered loading page.
  if (loading && !data) return <><WorkspaceLoadingSkeleton /><ThemeToggle floating /></>;

  if (!isAuthenticated) return <AuthScreen onAuthenticated={handleAuthenticated} onTryDemo={startDemo} notice={authNotice} />;

  if (loadError || !data) {
    return (
      <>
      <ThemeToggle floating />
      <main className="auth-screen">
        <section className="auth-card">
          <p className="eyebrow">WORKSPACE CONNECTION</p>
          <h1>We couldn't load your workspace.</h1>
          <p>{loadError || "The API did not return workspace data."}</p>
          {logoutError && <p className="auth-error logout-error" role="alert">{logoutError}</p>}
          <div className="auth-form">
            <button className="primary-button auth-submit" type="button" onClick={retryWorkspaceLoad}>Try again</button>
            <button className="secondary-button" type="button" onClick={logout} disabled={isLoggingOut}>
              {isLoggingOut ? "Signing out..." : logoutError ? "Retry sign out" : "Sign out"}
            </button>
          </div>
        </section>
      </main>
      </>
    );
  }

  const visibleNavigation = demoMode
    ? navigation.filter(({ id }) => demoNavigationIds.has(id))
    : navigation;
  const pageTitle = activeView === "Board" ? activeBoard?.name || "Project board" : activeView === "Overview" ? "Dashboard" : activeView === "Activity" ? "Timeline" : activeView;
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <AppSidebar
        activeView={activeView}
        activeBoardId={activeBoardId}
        workspaceName={workspaceName}
        workspaces={data.workspaces}
        currentWorkspaceId={data.current_workspace_id}
        onWorkspaceChange={switchWorkspace}
        activityCount={data.activity_events.length}
        onNavigate={navigate}
        onOpenBoard={openBoard}
        onCreateBoard={openNewBoard}
        boards={data.boards}
        currentUser={currentUser}
        canManageProjects={canManageWorkspace}
        onSignOut={logout}
        demoMode={demoMode}
      />
      <div className="main-content">
        {loading && <div className="workspace-inline-progress" role="status" aria-label="Updating workspace" />}
        {demoMode && (
          <div className="demo-mode-banner" role="status">
            <span><Sparkles size={14} /> Interactive demo · Sample data · Changes stay in this browser</span>
            <button type="button" onClick={logout}>Exit demo</button>
          </div>
        )}
        <header className="topbar">
          <div className="topbar-left">
            <button className="mobile-menu-button" type="button" aria-label={mobileMenuOpen ? "Close navigation" : "Open navigation"} aria-expanded={mobileMenuOpen} aria-controls="mobile-navigation-dialog" onClick={() => setMobileMenuOpen((value) => !value)}>
              <Menu size={19} />
            </button>
            <div className="breadcrumbs"><span>Workspace</span><span className="breadcrumb-divider">/</span><strong>{pageTitle}</strong></div>
          </div>
          <div className="topbar-actions">
            {!demoMode && <button
              className="command-search-trigger"
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              aria-label="Open command palette"
              aria-haspopup="dialog"
              aria-expanded={commandPaletteOpen}
            >
              <Search size={16} />
              <span>Search tasks, projects, and actions</span>
              <kbd>⌘ K</kbd>
            </button>}
            <ThemeToggle />
            {!demoMode && projectPulseEnabled && (
            <button className="ai-assistant-trigger pulse-trigger" type="button" onClick={() => setProjectPulseOpen(true)} aria-haspopup="dialog" aria-expanded={projectPulseOpen} disabled={demoMode} title={demoMode ? "Project Pulse is available for connected workspaces" : "Open Project Pulse"}>
              <Activity size={15} /><span>Project Pulse</span>
            </button>
            )}
            {!demoMode && aiAssistantEnabled && (
              <button className="ai-assistant-trigger" type="button" onClick={() => setAiAssistantOpen(true)} aria-haspopup="dialog" aria-expanded={aiAssistantOpen} disabled={demoMode} title={demoMode ? "AI assistant is available for connected workspaces" : "Open AI project assistant"}>
                <Sparkles size={15} /><span>AI assistant</span>
              </button>
            )}
            {!demoMode && <button className="icon-button notification-button" type="button" aria-label={"Notifications" + (unreadNotifications ? ", " + unreadNotifications + " unread" : "")} onClick={() => navigate("Notifications")}><Bell size={18} />{unreadNotifications > 0 && <span className="notification-count-badge">{Math.min(unreadNotifications, 99)}</span>}</button>}
            {!demoMode && <button
              className="topbar-profile-button"
              type="button"
              aria-label="Open account settings"
              onClick={() => navigate("Settings")}
            >
              <Avatar name={currentUser?.full_name || "You"} />
            </button>}
          </div>
        </header>

        {mobileMenuOpen && (
          <div className="mobile-nav-overlay" onClick={() => setMobileMenuOpen(false)}>
            <div
              id="mobile-navigation-dialog"
              className="mobile-nav-card"
              role="dialog"
              aria-modal="true"
              aria-label="CampusForge navigation"
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="mobile-nav-heading">
                <strong>CampusForge</strong>
                <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Close navigation"><X size={18} /></button>
              </div>
              <label className="mobile-workspace-select">
                <span>Current workspace</span>
                <select aria-label="Switch workspace" value={data.current_workspace_id || ""} onChange={(event) => switchWorkspace(event.target.value)} disabled={(data.workspaces || []).length < 2}>
                  {(data.workspaces || []).map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
                </select>
              </label>
              <nav className="mobile-nav-list" aria-label="Workspace navigation">
                {visibleNavigation.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className={"nav-item" + (activeView === id ? " active" : "")}
                    aria-current={activeView === id ? "page" : undefined}
                    onClick={() => navigate(id)}
                  >
                    <Icon size={18} />{label}
                  </button>
                ))}
              </nav>
            </div>
          </div>
        )}

        <main className="page-content" id="main-content" tabIndex={-1}>
          <div className="cf-page-transition" key={activeView === "Board" ? "Board-" + (activeBoardId || "none") : activeView}>
            <Suspense fallback={<div className="page-loading-state" role="status">Loading workspace section…</div>}>
              {renderPage()}
            </Suspense>
          </div>
        </main>
        <footer className="page-footer"><span>CampusForge Teams</span><span>Plan better. Collaborate smarter. Build together.</span></footer>
      </div>

      {projectDialogReady && (
        <Suspense fallback={null}>
          <ProjectDialog open={boardDialogOpen} onClose={() => setBoardDialogOpen(false)} onSave={saveBoard} />
        </Suspense>
      )}
      {taskDialogReady && (
        <Suspense fallback={dialogOpen ? <div className="task-dialog-loading" role="status">Opening task details…</div> : null}>
          <TaskDialog
            open={dialogOpen}
            task={editingTask}
            defaultListId={defaultListId}
            lists={data.lists.filter((list) => list.board_id === (editingTask?.board_id || activeBoard?.id))}
            users={data.users}
            assigneeIds={editingAssignees}
            comments={data.comments}
            currentUser={currentUser}
            onClose={closeDialog}
            onSave={saveTask}
            onDelete={deleteTask}
            onAddComment={addComment}
            allTasks={data.tasks}
            onAdvancedChanged={refreshWorkspace}
            refreshKey={realtimeVersion}
            activityEvents={data.activity_events.filter((event) => !editingTask || event.task_id === editingTask.id)}
            demoMode={demoMode}
            onDemoTaskUpdate={updateDemoTask}
          />
        </Suspense>
      )}
      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
            onNavigate={navigate}
            onOpenBoard={openBoard}
            onOpenTask={openTask}
            onCreateTask={() => openNewTask()}
            onCreateProject={openNewBoard}
            onSearchTasks={searchWorkspaceTasks}
            boards={data.boards}
            tasks={data.tasks}
          />
        </Suspense>
      )}
      {projectPulseEnabled && projectPulseOpen && (
        <Suspense fallback={null}>
          <ProjectPulseDashboard
            key={data.current_workspace_id}
            onClose={() => setProjectPulseOpen(false)}
            boards={data.boards}
            onOpenTask={(taskId) => {
              const task = data.tasks.find((item) => item.id === taskId);
              if (task) {
                setProjectPulseOpen(false);
                openTask(task);
              } else {
                setNotice("This task is not in your current workspace snapshot. Refresh the workspace and try again.");
              }
            }}
          />
        </Suspense>
      )}
      {aiAssistantOpen && (
        <Suspense fallback={null}>
          <AiAssistantPanel
            key={data.current_workspace_id}
            onClose={() => setAiAssistantOpen(false)}
            boards={data.boards}
            lists={data.lists}
            activeBoardId={activeBoardId}
            onTaskCreated={async () => {
              try { await refreshWorkspace(); } catch {}
              setNotice("AI task proposal created after your approval");
            }}
          />
        </Suspense>
      )}
      {notice && (
        <div
          className={"toast-message" + (notice.startsWith("Move failed") ? " toast-message-error" : "")}
          role={notice.startsWith("Move failed") ? "alert" : "status"}
        >
          {notice.startsWith("Move failed") ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
          {notice}
        </div>
      )}
    </div>
  );
}
