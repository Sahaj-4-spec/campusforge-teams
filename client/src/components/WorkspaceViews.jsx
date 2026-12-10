import { useEffect, useMemo, useState } from "react";
import {
  Activity, ArrowRight, ArrowUpRight, BarChart3, CalendarDays, CheckCircle2,
  CircleAlert, Clock3, FolderKanban, ListTodo, Plus, Users, Zap
} from "lucide-react";
import { analyticsApi } from "../lib/api.js";

const safeArray = (value) => Array.isArray(value) ? value : [];
const localDateKey = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};
const todayKey = () => localDateKey(new Date());
const isDoneList = (list) => /^(done|complete|completed|closed|resolved)$/i.test((list?.name || "").trim());
const listName = (task, lists) => lists.find((list) => list.id === task.list_id)?.name || "Unsorted";
const initials = (value) => (value || "Member").trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
const shortDate = (value) => value ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(value + "T00:00:00")) : "No due date";
const relativeTime = (value) => {
  const elapsed = Math.max(0, Date.now() - new Date(value).getTime());
  const minutes = Math.floor(elapsed / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + "h ago";
  return Math.floor(hours / 24) + "d ago";
};
const eventDate = (value) => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
const formatSnapshotDate = (value, options = { month: "short", day: "numeric" }) => {
  const [year, month, day] = String(value || "").slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return String(value || "Unknown date");
  return new Intl.DateTimeFormat(undefined, options).format(new Date(year, month - 1, day));
};
const isOverdue = (task, doneIds, today = todayKey()) => Boolean(task.due_date && task.due_date < today && !doneIds.has(task.id));

function getWorkspaceMetrics(data) {
  const tasks = safeArray(data.tasks);
  const lists = safeArray(data.lists);
  const boards = safeArray(data.boards);
  const users = safeArray(data.users);
  const assignments = safeArray(data.task_assignees);
  const events = safeArray(data.activity_events);
  const doneListIds = new Set(lists.filter(isDoneList).map((list) => list.id));
  const doneTasks = tasks.filter((task) => doneListIds.has(task.list_id));
  const doneIds = new Set(doneTasks.map((task) => task.id));
  const openTasks = tasks.filter((task) => !doneIds.has(task.id));
  const overdueTasks = openTasks.filter((task) => isOverdue(task, doneIds));
  const today = todayKey();
  const week = new Date();
  week.setDate(week.getDate() + 7);
  const weekKey = localDateKey(week);
  const dueSoon = openTasks.filter((task) => task.due_date && task.due_date >= today && task.due_date <= weekKey);
  const inProgress = openTasks.filter((task) => /progress|doing|active/i.test(listName(task, lists))).length;
  const completion = tasks.length ? Math.round(doneTasks.length / tasks.length * 100) : 0;
  return { tasks, lists, boards, users, assignments, events, doneListIds, doneTasks, doneIds, openTasks, overdueTasks, dueSoon, inProgress, completion };
}

function Avatar({ name, small = false }) {
  return <span className={"ref-avatar" + (small ? " ref-avatar-small" : "")} aria-label={name || "Team member"}>{initials(name)}</span>;
}

function PageHeading({ eyebrow, title, subtitle, action }) {
  return (
    <div className="ref-page-heading">
      <div>
        <p className="ref-eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="ref-subtitle">{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

function StatCard({ icon: Icon, label, value, note, tone = "lime" }) {
  return (
    <article className={"ref-stat-card ref-stat-" + tone}>
      <div className="ref-stat-top"><span className="ref-stat-icon"><Icon size={17} /></span><span className="ref-stat-note">{note}</span></div>
      <strong>{value}</strong>
      <span className="ref-stat-label">{label}</span>
    </article>
  );
}

function PanelTitle({ icon: Icon, title, action }) {
  return <div className="ref-panel-title"><h2><Icon size={16} />{title}</h2>{action}</div>;
}

function ProgressBar({ value, tone = "lime", label = "Progress" }) {
  const progress = Number.isFinite(Number(value)) ? Math.max(0, Math.min(100, Math.round(Number(value)))) : 0;
  return (
    <span
      className={"ref-progress ref-progress-" + tone}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progress}
      aria-valuetext={progress + "%"}
      style={{ "--cf-progress": progress / 100 }}
    ><i /></span>
  );
}

function BoardSummary({ projectRow, index, onOpenBoard }) {
  const { board, tasks, completed, overdue } = projectRow;
  const progress = tasks.length ? Math.round(completed / tasks.length * 100) : 0;
  const status = !tasks.length
    ? "No tasks"
    : completed === tasks.length
      ? "Complete"
      : overdue
        ? "Overdue"
        : "In progress";
  const palette = ["lime", "violet", "blue", "orange"];
  const tone = palette[index % palette.length];
  return (
    <button className="cf-dashboard-project-row" type="button" onClick={() => onOpenBoard(board)}>
      <span className={"ref-project-mark ref-mark-" + tone}><FolderKanban size={17} /></span>
      <span className="cf-dashboard-project-name">
        <strong>{board.name}</strong>
        <small>{board.description || (tasks.length + " tasks in this project")}</small>
      </span>
      <span className="cf-dashboard-project-progress">
        <span className="cf-dashboard-project-progress-top"><strong>{progress}%</strong><small>{completed}/{tasks.length} done</small></span>
        <ProgressBar value={progress} label={board.name + ": " + completed + " of " + tasks.length + " tasks complete"} tone={tone} />
      </span>
      <span className="cf-dashboard-project-meta">
        <span className={"cf-dashboard-status cf-dashboard-status-" + status.toLowerCase().replace(/\s+/g, "-")}>{status}</span>
        <small>{overdue ? overdue + " overdue" : tasks.length - completed + " open"}</small>
      </span>
      <ArrowUpRight size={16} className="ref-row-arrow" />
    </button>
  );
}

function TaskLine({ task, lists, onOpenTask }) {
  return (
    <button type="button" className="ref-task-row" onClick={() => onOpenTask(task)}>
      <span className={"ref-priority-dot ref-priority-" + (task.priority || "normal")} />
      <span className="ref-task-copy"><strong>{task.title}</strong><small>{listName(task, lists)} · {shortDate(task.due_date)}</small></span>
      <ArrowUpRight size={15} className="ref-row-arrow" />
    </button>
  );
}

function ActivityLine({ event, users, compact = false }) {
  const actor = users.find((user) => user.id === event.actor_id);
  return (
    <article className={"ref-activity-row" + (compact ? " ref-activity-compact" : "")}>
      <Avatar name={actor?.full_name || "Team member"} small />
      <div className="ref-activity-content">
        <p><strong>{actor?.full_name || "A team member"}</strong> {event.description || "updated the workspace"}</p>
        <time>{relativeTime(event.created_at)}</time>
      </div>
    </article>
  );
}

function WorkloadPanel({ metrics, title = "Team workload" }) {
  const openTaskIds = new Set(metrics.openTasks.map((task) => task.id));
  const assignedCounts = new Map(metrics.users.map((user) => [user.id, 0]));
  for (const assignment of metrics.assignments) {
    if (openTaskIds.has(assignment.task_id) && assignedCounts.has(assignment.user_id)) {
      assignedCounts.set(assignment.user_id, assignedCounts.get(assignment.user_id) + 1);
    }
  }
  const counts = metrics.users.map((user) => ({
    user,
    count: assignedCounts.get(user.id) || 0
  })).filter((item) => item.count > 0).sort((a, b) => b.count - a.count).slice(0, 5);
  const max = Math.max(1, ...counts.map((item) => item.count));
  return (
    <section className="ref-panel">
      <PanelTitle icon={Users} title={title} />
      {counts.length ? <div className="ref-workload-list">{counts.map(({ user, count }) => (
        <div className="ref-workload-row" key={user.id}>
          <Avatar name={user.full_name} small />
          <span className="ref-workload-name">{user.full_name}</span>
          <ProgressBar value={count / max * 100} />
          <strong>{count}</strong>
        </div>
      ))}</div> : <p className="ref-empty-copy">{metrics.users.length ? "No open assigned work in this workspace." : "Team workload will appear when members are added."}</p>}
      <p className="ref-panel-footnote">Open tasks assigned to each member</p>
    </section>
  );
}

export function DashboardOverview({ data, currentUser, onOpenBoard, onOpenTask, onCreateTask, onNavigate, demoMode = false }) {
  const metrics = getWorkspaceMetrics(data);
  const myTaskIds = new Set(metrics.assignments
    .filter((assignment) => assignment.user_id === data.current_user_id)
    .map((assignment) => assignment.task_id));
  const recentTasks = metrics.openTasks
    .filter((task) => myTaskIds.has(task.id))
    .sort((a, b) => (a.due_date || "9999").localeCompare(b.due_date || "9999"))
    .slice(0, 4);
  const events = [...metrics.events]
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 5);
  const firstName = (currentUser?.full_name || "there").split(/\s+/)[0];
  const today = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date());
  const workspaceName = data.workspaces?.find((item) => item.id === data.current_workspace_id)?.name || "Your workspace";

  // Aggregate once so the seven-column activity chart scales in O(events + 7).
  const activityByDay = new Map();
  for (const event of metrics.events) {
    const key = localDateKey(event.created_at);
    activityByDay.set(key, (activityByDay.get(key) || 0) + 1);
  }
  const weeklyActivity = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));
    const key = localDateKey(date);
    return {
      key,
      day: new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date),
      date: new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date),
      count: activityByDay.get(key) || 0
    };
  });
  const activityTotal = weeklyActivity.reduce((sum, item) => sum + item.count, 0);
  const activityMax = Math.max(1, ...weeklyActivity.map((item) => item.count));
  const circumference = 2 * Math.PI * 48;
  const completionOffset = circumference * (1 - metrics.completion / 100);

  const projectTasks = new Map();
  for (const task of metrics.tasks) {
    const current = projectTasks.get(task.board_id) || [];
    current.push(task);
    projectTasks.set(task.board_id, current);
  }
  const projectRows = metrics.boards.map((board) => {
    const tasks = projectTasks.get(board.id) || [];
    const completed = tasks.filter((task) => metrics.doneIds.has(task.id)).length;
    const overdue = tasks.filter((task) => isOverdue(task, metrics.doneIds)).length;
    return { board, tasks, completed, overdue };
  });
  const workspaceCompletionNote = metrics.tasks.length
    ? metrics.doneTasks.length + " of " + metrics.tasks.length + " tasks complete"
    : "Add tasks to calculate delivery progress";

  return (
    <div className="ref-page cf-dashboard-page">
      <PageHeading
        eyebrow={today.toUpperCase() + "  ·  " + workspaceName.toUpperCase()}
        title={"Good to see you, " + firstName}
        subtitle="Your workspace at a glance — progress, deadlines, and the work that needs attention."
        action={
          <div className="cf-dashboard-heading-actions">
            {!demoMode && <span className="ref-live-indicator"><i /> Live workspace data</span>}
            <button className="ref-primary-button" type="button" onClick={onCreateTask}><Plus size={16} /> New task</button>
          </div>
        }
      />

      <section className="ref-stat-grid cf-dashboard-kpis" aria-label="Workspace key metrics">
        <StatCard icon={CheckCircle2} label="Completed tasks" value={metrics.doneTasks.length} note={metrics.tasks.length ? metrics.completion + "% of all tasks" : "No tasks yet"} tone="green" />
        <StatCard icon={ListTodo} label="Open tasks" value={metrics.openTasks.length} note={metrics.inProgress + " in progress"} tone="ink" />
        <StatCard icon={CalendarDays} label="Due in 7 days" value={metrics.dueSoon.length} note="Upcoming deadlines" tone="violet" />
        <StatCard icon={CircleAlert} label="Overdue tasks" value={metrics.overdueTasks.length} note={metrics.overdueTasks.length ? "Needs follow-up" : "No overdue work"} tone="orange" />
      </section>

      <section className="cf-dashboard-insight-grid" aria-label="Delivery and team activity">
        <article className="ref-panel cf-dashboard-completion-panel">
          <div className="cf-dashboard-panel-heading">
            <div><span className="ref-section-label">DELIVERY OVERVIEW</span><h2>Workspace completion</h2></div>
            <button type="button" className="ref-text-action" onClick={() => onNavigate("Reports")}>View analytics <ArrowUpRight size={14} /></button>
          </div>
          <div className="cf-dashboard-completion-content">
            <div className="cf-dashboard-ring-wrap">
              <svg className="cf-dashboard-ring" viewBox="0 0 120 120" role="img" aria-label={metrics.tasks.length ? metrics.completion + " percent of workspace tasks completed" : "No tasks available to calculate completion"}>
                <circle className="cf-dashboard-ring-track" cx="60" cy="60" r="48" />
                <circle
                  className="cf-dashboard-ring-value"
                  cx="60" cy="60" r="48"
                  strokeDasharray={circumference}
                  strokeDashoffset={completionOffset}
                  style={{ "--cf-ring-circumference": circumference }}
                  transform="rotate(-90 60 60)"
                />
              </svg>
              <div className="cf-dashboard-ring-center">
                <strong>{metrics.tasks.length ? metrics.completion + "%" : "—"}</strong>
                <span>{metrics.tasks.length ? "complete" : "no tasks"}</span>
              </div>
            </div>
            <div className="cf-dashboard-completion-copy">
              <strong>{workspaceCompletionNote}</strong>
              <p>Each task counts once. Empty projects do not change the workspace completion rate.</p>
              <div className="cf-dashboard-completion-legend">
                <span><i className="cf-legend-complete" /> Completed <strong>{metrics.doneTasks.length}</strong></span>
                <span><i className="cf-legend-open" /> Still open <strong>{metrics.openTasks.length}</strong></span>
              </div>
              <div className="cf-dashboard-completion-footer">
                <span>{metrics.boards.length} projects</span>
                <span>{metrics.users.length} team members</span>
              </div>
            </div>
          </div>
        </article>

        <article className="ref-panel cf-dashboard-activity-panel">
          <div className="cf-dashboard-panel-heading">
            <div><span className="ref-section-label">TEAM MOMENTUM</span><h2>Activity this week</h2></div>
            <span className="cf-dashboard-activity-total">{activityTotal} <small>updates</small></span>
          </div>
          <div className="cf-dashboard-activity-chart" role="img" aria-label={"Workspace activity in the last seven days: " + weeklyActivity.map((item) => item.date + " " + item.count + " updates").join(", ")}>
            {weeklyActivity.map((item, index) => (
              <div className="cf-dashboard-activity-column" key={item.key} title={item.date + ": " + item.count + " workspace updates"}>
                <strong>{item.count}</strong>
                <span className="cf-dashboard-activity-track"><i style={{ height: (item.count / activityMax * 100) + "%" }} /></span>
                <small>{item.day}</small>
                {index === 6 && <span className="cf-dashboard-today-label">Today</span>}
              </div>
            ))}
          </div>
          <p className="ref-chart-note">Recorded project and task updates over the last seven days. Counts come from the workspace activity feed.</p>
        </article>
      </section>

      <section className="cf-dashboard-main-grid">
        <article className="ref-panel cf-dashboard-projects-panel">
          <PanelTitle
            icon={FolderKanban}
            title="Project delivery"
            action={<button type="button" className="ref-text-action" onClick={() => onNavigate("Projects")}>All projects <ArrowUpRight size={14} /></button>}
          />
          <div className="cf-dashboard-project-table">
            <div className="cf-dashboard-project-head"><span aria-hidden="true" /><span>Project</span><span>Completion</span><span>Status</span><span aria-hidden="true" /></div>
            {projectRows.length ? projectRows.map((projectRow, index) => (
              <BoardSummary key={projectRow.board.id} projectRow={projectRow} index={index} onOpenBoard={onOpenBoard} />
            )) : (
              <div className="ref-empty"><FolderKanban size={22} /><strong>No projects yet</strong><span>Create your first project board to start planning work.</span><button className="ref-outline-button" type="button" onClick={() => onNavigate("Projects")}>Go to projects</button></div>
            )}
          </div>
          {projectRows.length > 0 && <p className="ref-panel-footnote">Progress is based on completed tasks divided by total tasks in each project.</p>}
        </article>

        <article className="ref-panel cf-dashboard-tasks-panel">
          <PanelTitle
            icon={ListTodo}
            title="My tasks"
            action={!demoMode && <button className="ref-text-action" type="button" onClick={() => onNavigate("My Tasks")}>Open list <ArrowUpRight size={14} /></button>}
          />
          {recentTasks.length ? (
            <div className="ref-task-list">{recentTasks.map((task) => <TaskLine key={task.id} task={task} lists={metrics.lists} onOpenTask={onOpenTask} />)}</div>
          ) : <p className="ref-empty-copy">You’re all caught up. Open tasks assigned to you will appear here.</p>}
          <div className="cf-dashboard-task-summary">
            <span><strong>{metrics.dueSoon.length}</strong> due this week</span>
            <span><strong>{metrics.overdueTasks.length}</strong> overdue across workspace</span>
          </div>
        </article>
      </section>

      <section className="cf-dashboard-secondary-grid">
        <WorkloadPanel metrics={metrics} title="Team workload" />
        <article className="ref-panel cf-dashboard-recent-panel">
          <PanelTitle
            icon={Activity}
            title="Recent activity"
            action={<button className="ref-text-action" type="button" onClick={() => onNavigate("Activity")}>Timeline <ArrowUpRight size={14} /></button>}
          />
          {events.length ? <div className="ref-activity-list">{events.map((event) => <ActivityLine key={event.id} event={event} users={metrics.users} compact />)}</div> : <p className="ref-empty-copy">Project and task updates will appear here as your team works.</p>}
        </article>
      </section>
      <p className="ref-panel-footnote cf-dashboard-data-note">Live workspace records · {metrics.tasks.length} tasks · {metrics.boards.length} projects · Activity refreshed with workspace updates.</p>
    </div>
  );
}

export function WorkspaceTimeline({ data }) {
  const [filter, setFilter] = useState("all");
  const metrics = getWorkspaceMetrics(data);
  const events = useMemo(() => [...metrics.events].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)), [metrics.events]);
  const filtered = events.filter((event) => {
    if (filter === "today") return new Date(event.created_at).toDateString() === new Date().toDateString();
    if (filter === "week") return Date.now() - new Date(event.created_at).getTime() <= 7 * 86400000;
    return true;
  });
  const grouped = filtered.reduce((groups, event) => {
    const key = new Date(event.created_at).toDateString();
    if (!groups[key]) groups[key] = [];
    groups[key].push(event);
    return groups;
  }, {});
  return (
    <div className="ref-page">
      <PageHeading eyebrow="WORKSPACE HISTORY" title="Activity timeline" subtitle="A shared view of the changes, decisions, and progress happening across your projects." />
      <section className="ref-panel ref-timeline-panel">
        <div className="ref-timeline-toolbar">
          <div><span className="ref-section-label">LATEST UPDATES</span><strong>{filtered.length} updates</strong></div>
          <div className="ref-filter-group" aria-label="Filter activity">
            {[["all", "All activity"], ["today", "Today"], ["week", "Last 7 days"]].map(([value, label]) => <button className={filter === value ? "selected" : ""} key={value} type="button" onClick={() => setFilter(value)}>{label}</button>)}
          </div>
        </div>
        {Object.keys(grouped).length ? <div className="ref-timeline">{Object.entries(grouped).map(([day, dayEvents]) => (
          <section className="ref-timeline-day" key={day}>
            <div className="ref-timeline-date"><span />{eventDate(dayEvents[0].created_at)}</div>
            <div className="ref-timeline-events">
              {dayEvents.map((event) => {
                const actor = metrics.users.find((user) => user.id === event.actor_id);
                return <article className="ref-timeline-event" key={event.id}>
                  <span className="ref-timeline-node" />
                  <Avatar name={actor?.full_name || "Team member"} />
                  <div className="ref-timeline-card">
                    <div><p><strong>{actor?.full_name || "A team member"}</strong> {event.description || "updated the workspace"}</p><time>{new Date(event.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time></div>
                    <small>Workspace activity</small>
                  </div>
                </article>;
              })}
            </div>
          </section>
        ))}</div> : <div className="ref-empty"><Activity size={24} /><strong>No activity in this view</strong><span>Try another time filter or check back after your team makes an update.</span></div>}
      </section>
    </div>
  );
}

export function WorkspaceReports({ data, realtimeVersion = 0 }) {
  const metrics = getWorkspaceMetrics(data);
  const todayDate = new Date();
  const defaultTo = todayDate.toISOString().slice(0, 10);
  const defaultFromDate = new Date(todayDate);
  defaultFromDate.setDate(defaultFromDate.getDate() - 29);
  const [historyFrom, setHistoryFrom] = useState(defaultFromDate.toISOString().slice(0, 10));
  const [historyTo, setHistoryTo] = useState(defaultTo);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [serverAnalytics, setServerAnalytics] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setServerAnalytics(null);
    analyticsApi.get()
      .then((result) => { if (!cancelled) setServerAnalytics(result); })
      .catch(() => { if (!cancelled) setServerAnalytics(null); });
    return () => { cancelled = true; };
  }, [data, realtimeVersion]);

  useEffect(() => {
    let cancelled = false;
    if (!historyFrom || !historyTo || historyTo < historyFrom) {
      setHistoryError("Choose a valid date range.");
      setHistory([]);
      return () => { cancelled = true; };
    }
    setHistoryLoading(true);
    setHistoryError("");
    analyticsApi.history(historyFrom, historyTo)
      .then((rows) => { if (!cancelled) setHistory(rows || []); })
      .catch((error) => { if (!cancelled) setHistoryError(error.message || "Could not load analytics history."); })
      .finally(() => { if (!cancelled) setHistoryLoading(false); });
    return () => { cancelled = true; };
  }, [historyFrom, historyTo, realtimeVersion]);

  const trendPoints = useMemo(() => {
    const rows = history.slice(-30);
    if (!rows.length) return [];
    const timestamps = rows.map((row) => new Date(row.snapshot_date + "T00:00:00").getTime());
    const firstTimestamp = Math.min(...timestamps);
    const lastTimestamp = Math.max(...timestamps);
    return rows.map((row, index) => {
      const total = Number(row.total_tasks) || 0;
      const completed = Number(row.completed_tasks) || 0;
      const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;
      const timestamp = timestamps[index];
      const x = firstTimestamp === lastTimestamp
        ? 384
        : 58 + ((timestamp - firstTimestamp) / (lastTimestamp - firstTimestamp)) * 652;
      const y = 178 - (percentage / 100) * 148;
      return { ...row, total, completed, percentage, x, y };
    });
  }, [history]);

  const trendLinePath = trendPoints.map((point, index) =>
    (index === 0 ? "M " : "L ") + point.x.toFixed(2) + " " + point.y.toFixed(2)
  ).join(" ");
  const trendAreaPath = trendPoints.length
    ? "M " + trendPoints[0].x.toFixed(2) + " 178 " +
      trendPoints.map((point) => "L " + point.x.toFixed(2) + " " + point.y.toFixed(2)).join(" ") +
      " L " + trendPoints[trendPoints.length - 1].x.toFixed(2) + " 178 Z"
    : "";
  const trendLatest = trendPoints.length ? trendPoints[trendPoints.length - 1] : null;
  const trendFirst = trendPoints.length ? trendPoints[0] : null;
  const trendChange = trendLatest && trendFirst ? trendLatest.percentage - trendFirst.percentage : 0;
  const trendLabels = trendPoints.length
    ? [trendPoints[0], trendPoints[Math.floor((trendPoints.length - 1) / 2)], trendPoints[trendPoints.length - 1]]
        .filter((point, index, points) => points.findIndex((item) => item.snapshot_date === point.snapshot_date) === index)
    : [];

  const projectRows = metrics.boards.map((board) => {
    const tasks = metrics.tasks.filter((task) => task.board_id === board.id);
    const done = tasks.filter((task) => metrics.doneIds.has(task.id)).length;
    const overdue = tasks.filter((task) => isOverdue(task, metrics.doneIds)).length;
    const progress = tasks.length ? Math.round(done / tasks.length * 100) : 0;
    const status = !tasks.length
      ? "No tasks"
      : done === tasks.length
        ? "Complete"
        : overdue > 0
          ? "Overdue"
          : "In progress";
    return { board, tasks, done, overdue, progress, status };
  });

  const weekly = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));
    const key = date.toDateString();
    const count = metrics.events.filter((event) => new Date(event.created_at).toDateString() === key).length;
    return { day: new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date), date: key, count };
  });
  const weeklyMax = Math.max(1, ...weekly.map((item) => item.count));
  const assignedOpen = metrics.assignments.filter((assignment) => metrics.openTasks.some((task) => task.id === assignment.task_id));
  const totalAssigned = assignedOpen.length;
  const workload = metrics.users.map((user) => ({
    user,
    count: assignedOpen.filter((assignment) => assignment.user_id === user.id).length
  })).sort((a, b) => b.count - a.count).slice(0, 5);

  const completedTaskCount = serverAnalytics?.completed_tasks ?? metrics.doneTasks.length;
  const totalTaskCount = serverAnalytics?.total_tasks ?? metrics.tasks.length;
  const overallCompletion = totalTaskCount > 0
    ? Math.round((completedTaskCount / totalTaskCount) * 100)
    : null;
  const overdueCount = serverAnalytics?.overdue_tasks ?? metrics.overdueTasks.length;
  const progressNote = totalTaskCount > 0
    ? completedTaskCount + " of " + totalTaskCount + " tasks · count-based"
    : "No tasks yet";

  return (
    <div className="ref-page">
      <PageHeading eyebrow="WORKSPACE PERFORMANCE" title="Project analytics" subtitle="A live summary calculated from your accessible projects, tasks, assignments, and activity." action={<span className="ref-live-indicator"><i /> Live workspace data</span>} />
      <section className="ref-stat-grid ref-report-stats">
        <StatCard icon={CheckCircle2} label="Tasks completed" value={completedTaskCount} note={totalTaskCount + " total tasks"} tone="green" />
        <StatCard icon={BarChart3} label="Overall completion" value={overallCompletion == null ? "—" : overallCompletion + "%"} note={progressNote} tone="violet" />
        <StatCard icon={CircleAlert} label="Overdue tasks" value={overdueCount} note="Open tasks past due" tone="orange" />
        <StatCard icon={Users} label="Team members" value={metrics.users.length} note={totalAssigned + " active assignments"} tone="blue" />
      </section>
      <p className="ref-panel-footnote ref-report-method-note">Overall completion is completed tasks ÷ all accessible tasks. Each task counts once; projects with no tasks do not lower the workspace percentage.</p>

      <section className="ref-panel feature-analytics-history">
        <div className="ref-panel-title">
          <h2><Activity size={16} /> Completion trend</h2>
          <button className="secondary-button" type="button" onClick={() => analyticsApi.exportCsv(historyFrom, historyTo).catch((error) => setHistoryError(error.message || "Could not export analytics."))} disabled={!history.length || historyLoading}>Export CSV</button>
        </div>
        <div className="feature-analytics-filters">
          <label>From<input type="date" value={historyFrom} max={historyTo} onChange={(event) => setHistoryFrom(event.target.value)} /></label>
          <label>To<input type="date" value={historyTo} min={historyFrom} max={defaultTo} onChange={(event) => setHistoryTo(event.target.value)} /></label>
        </div>
        {historyError && <p className="auth-error" role="alert">{historyError}</p>}
        {historyLoading ? (
          <p className="feature-muted" role="status">Loading daily snapshots…</p>
        ) : history.length ? (
          <>
            <div className="analytics-trend-summary" aria-live="polite">
              <div><span>Latest snapshot</span><strong>{trendLatest ? trendLatest.percentage + "%" : "—"}</strong></div>
              <div><span>Change over shown period</span><strong className={trendChange > 0 ? "analytics-trend-up" : trendChange < 0 ? "analytics-trend-down" : ""}>{trendLatest ? (trendChange > 0 ? "+" : "") + trendChange + " pp" : "—"}</strong></div>
              <div><span>Snapshots shown</span><strong>{trendPoints.length}</strong></div>
            </div>
            <div className="analytics-trend-chart">
              <svg
                className="analytics-trend-svg"
                viewBox="0 0 760 228"
                role="img"
                aria-label={trendLatest
                  ? "Daily task completion from " + formatSnapshotDate(trendPoints[0].snapshot_date) + " to " + formatSnapshotDate(trendLatest.snapshot_date) + ". Latest snapshot: " + trendLatest.completed + " of " + trendLatest.total + " tasks complete, " + trendLatest.percentage + " percent."
                  : "No chartable daily snapshots."}
              >
                <title>Daily completed-task percentage. Each task counts once.</title>
                <defs>
                  <linearGradient id="cf-analytics-area" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor="var(--purple)" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="var(--purple)" stopOpacity="0.015" />
                  </linearGradient>
                </defs>
                {[0, 25, 50, 75, 100].map((tick) => {
                  const y = 178 - (tick / 100) * 148;
                  return <g key={tick}>
                    <line className="analytics-trend-grid" x1="58" y1={y} x2="710" y2={y} />
                    <text className="analytics-trend-axis" x="44" y={y + 4} textAnchor="end">{tick}%</text>
                  </g>;
                })}
                {trendPoints.length > 0 && <>
                  <path className="analytics-trend-area" d={trendAreaPath} />
                  <path className="analytics-trend-line" d={trendLinePath} pathLength="100" />
                  {trendPoints.map((point) => (
                    <circle className="analytics-trend-point" key={point.snapshot_date} cx={point.x} cy={point.y} r="4.5">
                      <title>{point.snapshot_date}: {point.completed} of {point.total} tasks complete ({point.percentage}%)</title>
                    </circle>
                  ))}
                  {trendLabels.map((point, index) => (
                    <text className="analytics-trend-axis analytics-trend-date" key={point.snapshot_date} x={point.x} y="216" textAnchor={index === 0 ? "start" : index === trendLabels.length - 1 ? "end" : "middle"}>
                      {formatSnapshotDate(point.snapshot_date)}
                    </text>
                  ))}
                </>}
              </svg>
            </div>
            <p className="ref-chart-note">Daily workspace snapshots · completed tasks ÷ total tasks · most recent 30 available snapshots in the selected range.</p>
            <div className="ref-health-table feature-history-table">
              <div className="ref-health-head"><span>Date</span><span>Tasks</span><span>Completed</span><span>Overdue / Unassigned</span></div>
              {history.slice(-10).reverse().map((row) => <div className="ref-health-row" key={row.snapshot_date}>
                <strong>{row.snapshot_date}</strong><span>{row.total_tasks}</span><span>{row.completed_tasks}</span><span>{row.overdue_tasks} / {row.unassigned_tasks}</span>
              </div>)}
            </div>
          </>
        ) : <p className="ref-empty-copy">Daily snapshots appear here as your workspace is used. Historical reporting starts after the first scheduled snapshot.</p>}
      </section>

      {serverAnalytics && (
        <section className="ref-panel">
          <PanelTitle icon={Users} title="Server-verified team productivity" />
          <div className="feature-analytics-summary">
            <div><strong>{serverAnalytics.unassigned_tasks}</strong><span>Unassigned tasks</span></div>
            <div><strong>{serverAnalytics.overdue_tasks}</strong><span>Overdue open tasks</span></div>
            <div><strong>{serverAnalytics.completion_percent}%</strong><span>Completed across workspace</span></div>
          </div>
          {serverAnalytics.members?.length ? <div className="ref-health-table feature-analytics-members">
            <div className="ref-health-head"><span>Team member</span><span>Open tasks</span><span>Completed</span><span>Activity</span></div>
            {serverAnalytics.members.map((member) => <div className="ref-health-row" key={member.user_id}>
              <strong>{member.full_name}</strong><span>{member.open_tasks}</span><span>{member.completed_tasks}</span>
              <span className="ref-health-task-count">{member.open_tasks + member.completed_tasks} assigned</span>
            </div>)}
          </div> : <p className="ref-empty-copy">No assigned team work yet.</p>}
        </section>
      )}
      <section className="ref-panel">
        <PanelTitle icon={FolderKanban} title="Project progress by board" />
        {projectRows.length ? (
          <>
            <div className="ref-health-table">
              <div className="ref-health-head"><span>Project</span><span>Progress</span><span>Status</span><span>Tasks</span></div>
              {projectRows.map((row) => <div className="ref-health-row" key={row.board.id}>
                <strong>{row.board.name}</strong>
                <div className="ref-health-progress"><ProgressBar value={row.progress} label={row.board.name + ": " + row.done + " of " + row.tasks.length + " tasks complete"} /><span>{row.progress}%</span></div>
                <span className={"ref-health-status " + row.status.toLowerCase().replace(/\s+/g, "-")}>{row.status}</span>
                <span className="ref-health-task-count">{row.done}/{row.tasks.length} complete{row.overdue ? " · " + row.overdue + " overdue" : ""}</span>
              </div>)}
            </div>
            <p className="ref-panel-footnote">Progress is task-count based. “Overdue” means at least one open task has passed its due date; “Complete” means every task is complete.</p>
          </>
        ) : <p className="ref-empty-copy">Create a project to start tracking workspace health.</p>}
      </section>

      <div className="ref-report-grid">
        <section className="ref-panel">
          <PanelTitle icon={Activity} title="Weekly workspace activity" />
          <p className="ref-chart-note">Recorded workspace updates over the last seven days</p>
          <div className="ref-week-chart" role="img" aria-label={"Recorded workspace updates: " + weekly.map((item) => item.day + " " + item.count).join(", ")}>
            {weekly.map((item) => <div className="ref-week-column" key={item.date} aria-hidden="true">
              <strong>{item.count}</strong><span className="ref-week-track"><i style={{ height: (item.count / weeklyMax * 100) + "%" }} /></span><small>{item.day}</small>
            </div>)}
          </div>
        </section>
        <section className="ref-panel">
          <PanelTitle icon={Users} title="Workload distribution" />
          <p className="ref-chart-note">Open task assignments by team member</p>
          {workload.length ? <div className="ref-workload-list ref-report-workload">{workload.map(({ user, count }) => <div className="ref-workload-row" key={user.id}><Avatar name={user.full_name} small /><span className="ref-workload-name">{user.full_name}</span><ProgressBar value={totalAssigned ? count / totalAssigned * 100 : 0} label={user.full_name + ": " + count + " of " + totalAssigned + " open assignments"} /><strong>{count}</strong></div>)}</div> : <p className="ref-empty-copy">No open task assignments yet.</p>}
        </section>
      </div>
      <p className="ref-panel-footnote ref-report-footnote">Reports use live workspace records. No estimated revenue, time tracking, or forecast figures are shown.</p>
    </div>
  );
}
