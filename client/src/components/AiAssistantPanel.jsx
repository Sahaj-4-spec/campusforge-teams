import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  BrainCircuit,
  CheckCircle2,
  CalendarDays,
  ClipboardCheck,
  CircleHelp,
  Clock3,
  FileText,
  Files,
  Lightbulb,
  LoaderCircle,
  LockKeyhole,
  MessageSquare,
  MessagesSquare,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  X
} from "lucide-react";
import { aiApi } from "../lib/api.js";
import ProposalReviewDrawer from "./ProposalReviewDrawer.jsx";

const MODES = [
  { id: "ask", label: "Ask", icon: MessageSquare },
  { id: "agent", label: "Agent", icon: BrainCircuit },
  { id: "research", label: "Research", icon: BookOpen },
  { id: "summary", label: "Summary", icon: FileText },
  { id: "task_breakdown", label: "Task plan", icon: Target },
  { id: "risk_review", label: "Risk review", icon: ShieldCheck },
  { id: "meeting_summary", label: "Meeting notes", icon: CalendarDays },
  { id: "chat_summary", label: "Team chat", icon: MessagesSquare },
  { id: "file_summary", label: "Document", icon: Files }
];

const SUMMARIZABLE_FILE_TYPES = new Set([
  "text/plain", "text/markdown", "text/csv", "text/tab-separated-values",
  "text/xml", "application/xml", "application/json", "application/yaml",
  "text/yaml", "application/toml", "text/javascript", "application/javascript",
  "text/typescript", "text/css", "text/x-python", "text/x-rust"
]);

function canSummarizeFile(file) {
  return file
    && file.scan_status === "clean"
    && SUMMARIZABLE_FILE_TYPES.has(String(file.media_type || "").toLowerCase())
    && Number(file.size_bytes) > 0
    && Number(file.size_bytes) <= 128 * 1024;
}

const STARTERS = [
  { label: "What's blocking progress?", prompt: "Review the current project records and identify the most important blockers. Cite the tasks that support each finding." },
  { label: "Summarize this project", prompt: "Give me a concise project status summary, including urgent work, overdue tasks, and the next useful steps." },
  { label: "Break down a deliverable", prompt: "Propose a practical task breakdown for the next major deliverable based on the current project context. Do not create any tasks." }
];

const MODE_STARTERS = {
  agent: [
    { label: "Plan my next sprint", prompt: "Act as my read-only project agent. Review the authorized project tasks, meeting notes and shared-channel discussion. Identify the highest-value next steps and return a prioritized task plan with evidence references. Do not create anything." },
    { label: "Prepare a recovery plan", prompt: "Review overdue and high-priority work, recorded meeting decisions and shared-channel discussions. Propose a practical recovery sequence and draft follow-up tasks. Cite every source and do not change project records." }
  ],
  research: [
    { label: "Research project status", prompt: "Prepare an evidence-backed internal research brief on current project status, delivery risks, recorded decisions and unresolved questions. Cite authorized boards, tasks, meeting notes and shared-channel messages. Do not use or imply public-web research." },
    { label: "Find unresolved decisions", prompt: "Compare authorized meeting notes and shared-channel discussion. Identify decisions that are explicitly recorded, unresolved questions and proposed next steps. Separate facts from suggestions and cite sources." }
  ],
  meeting_summary: [
    { label: "Summarize latest meetings", prompt: "Summarize the authorized meeting notes. Separate explicit decisions, action items, unresolved questions, owners, and dates. Cite meeting notes." }
  ],
  chat_summary: [
    { label: "Summarize team decisions", prompt: "Summarize decisions and explicit action items from the authorized shared-channel messages. Separate proposals from approved decisions and cite message references." }
  ],
  file_summary: [
    { label: "Summarize selected document", prompt: "Summarize the selected document. Identify its purpose, key facts, important dates, decisions, risks, and explicit action items. Cite the source [F1]." }
  ]
};

function modeDescription(mode, previewMode) {
  if (mode === "agent") {
    return previewMode
      ? "The local preview agent reviews authorized project tasks, meeting notes and shared-channel messages, then prepares deterministic follow-up suggestions. It is not a generative model and cannot change your workspace."
      : "The project agent reviews permission-scoped workspace records and prepares a prioritized plan. Proposed tasks remain drafts until a workspace member explicitly approves them.";
  }
  if (mode === "research") {
    return previewMode
      ? "Build an internal evidence brief from authorized project, meeting and shared-channel records. This deterministic preview does not browse the public web or read private direct messages."
      : "Create a source-linked internal research brief from authorized project, meeting and shared-channel records. Public-web research and private direct messages are not included.";
  }
  if (mode === "meeting_summary") return previewMode
    ? "Inspect authorized meeting notes and recorded action items. This preview extracts recorded fields without calling a model."
    : "Review decisions and action items from authorized meeting notes.";
  if (mode === "chat_summary") return previewMode
    ? "Inspect recent authorized shared-channel messages. Direct messages are excluded; this preview extracts records without calling a model."
    : "Review recent decisions and action items from authorized shared-channel messages.";
  if (mode === "file_summary") return previewMode
    ? "Inspect one selected clean UTF-8 text document inside the CampusForge API. No external provider receives the file."
    : "Summarize one selected clean text document. The file is sent only after you acknowledge the data-sharing notice.";
  if (mode === "task_breakdown") return previewMode
    ? "Generate deterministic follow-up suggestions from the selected project's authorized task records. Save them for human review; nothing is created automatically."
    : "Draft a task breakdown for review. Saving creates a proposal only; task creation needs a separate approval.";
  return previewMode
    ? "Try the local rules-based summary and risk signals. Free-form generative reasoning requires an approved model provider."
    : "Ask about accessible project records, request a concise summary, or draft a task plan for your team.";
}

function parseProposal(content) {
  try {
    const value = JSON.parse(content);
    if (!value || !Array.isArray(value.tasks)) return null;
    return value;
  } catch {
    return null;
  }
}

function AssistantAnswer({ message, onSaveProposal, proposalSaving = false }) {
  const proposal = ["task_breakdown", "agent"].includes(message.mode) ? parseProposal(message.content) : null;
  const proposalTasks = proposal && Array.isArray(proposal.tasks)
    ? proposal.tasks.filter((task) => task && typeof task === "object" && typeof task.title === "string").slice(0, 8)
    : [];

  return (
    <div className="ai-answer-body">
      {proposal ? (
        <>
          {proposal.summary && <p className="ai-proposal-summary">{proposal.summary}</p>}
          <div className="ai-proposal-list">
            {proposalTasks.map((task, index) => (
              <article className="ai-proposal-card" key={task.title + "-" + index}>
                <div className="ai-proposal-card-top">
                  <span className="ai-proposal-number">{index + 1}</span>
                  <strong>{task.title}</strong>
                  <span className={"ai-priority ai-priority-" + (["low", "medium", "high"].includes(String(task.priority).toLowerCase()) ? String(task.priority).toLowerCase() : "medium")}>{task.priority || "medium"}</span>
                </div>
                {task.description && <p>{task.description}</p>}
                <div className="ai-proposal-meta">
                  {Number.isFinite(Number(task.estimated_minutes)) && <span><Clock3 size={12} /> {task.estimated_minutes} min estimate</span>}
                  {task.reason && <span>{task.reason}</span>}
                </div>
                {Array.isArray(task.source_refs) && task.source_refs.length > 0 && (
                  <div className="ai-source-references">{task.source_refs.slice(0, 6).map((reference) => <span className="ai-source-chip" key={reference}>{reference}</span>)}</div>
                )}
              </article>
            ))}
          </div>
          <div className="ai-proposal-actions">
            <button className="ai-proposal-create" type="button" onClick={() => onSaveProposal?.(proposalTasks)} disabled={!onSaveProposal || proposalSaving || proposalTasks.length === 0}>
              {proposalSaving ? <><LoaderCircle size={13} className="ai-spin" /> Saving for review…</> : <>Save proposal for approval <ArrowUpRight size={13} /></>}
            </button>
          </div>
          <p className="ai-proposal-disclaimer"><LockKeyhole size={13} /> Suggestions only. Saving does not create or change tasks. A workspace member with write permission must separately approve the complete proposal; CampusForge then rechecks permissions and project state before committing it.</p>
        </>
      ) : (
        <p className="ai-answer-copy">{message.content}</p>
      )}
    </div>
  );
}

export default function AiAssistantPanel({ onClose, boards = [], lists = [], activeBoardId = "", onTaskCreated }) {
  const [status, setStatus] = useState(null);
  const [statusError, setStatusError] = useState("");
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false);
  const [mode, setMode] = useState("ask");
  const [boardId, setBoardId] = useState(activeBoardId || "");
  const [availableFiles, setAvailableFiles] = useState([]);
  const [selectedFileId, setSelectedFileId] = useState("");
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState("");
  const initialTargetBoardId = activeBoardId || boards[0]?.id;
  const [proposalListId, setProposalListId] = useState(
    lists.find((list) => list.board_id === initialTargetBoardId && /^(to do|todo)$/i.test(list.name))?.id
      || lists.find((list) => list.board_id === initialTargetBoardId)?.id
      || ""
  );
  const [messages, setMessages] = useState([]);
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [savedProposals, setSavedProposals] = useState([]);
  const [proposalAudit, setProposalAudit] = useState([]);
  const [proposalReviewOpen, setProposalReviewOpen] = useState(false);
  const [selectedProposalId, setSelectedProposalId] = useState("");
  const [proposalSaving, setProposalSaving] = useState(false);
  const [proposalWorking, setProposalWorking] = useState(false);
  const [proposalActionError, setProposalActionError] = useState("");
  const closeProposalReview = useCallback(() => setProposalReviewOpen(false), []);
  const endRef = useRef(null);
  const panelRef = useRef(null);
  const conversationGeneration = useRef(0);
  const onCloseRef = useRef(onClose);
  const loadingRef = useRef(loading);
  onCloseRef.current = onClose;
  loadingRef.current = loading;
  const availableModes = useMemo(() => new Set(status?.modes || MODES.map((item) => item.id)), [status]);

  useEffect(() => {
    let cancelled = false;
    aiApi.status()
      .then((value) => { if (!cancelled) setStatus(value); })
      .catch((requestError) => {
        if (!cancelled) setStatusError(requestError.message || "Could not check AI availability.");
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([aiApi.proposals(), aiApi.proposalAudit()])
      .then(([items, events]) => {
        if (cancelled) return;
        if (Array.isArray(items)) setSavedProposals(items);
        if (Array.isArray(events)) setProposalAudit(events);
      })
      .catch((requestError) => {
        if (!cancelled) setProposalActionError(requestError.message || "Saved proposals are unavailable.");
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const targetBoardId = boardId || activeBoardId || boards[0]?.id;
    const scopedLists = boardId
      ? lists.filter((list) => list.board_id === boardId)
      : lists;
    const preferredLists = targetBoardId
      ? scopedLists.filter((list) => list.board_id === targetBoardId)
      : scopedLists;
    const nextList = preferredLists.find((list) => /^(to do|todo)$/i.test(list.name))
      || preferredLists[0]
      || scopedLists.find((list) => /^(to do|todo)$/i.test(list.name))
      || scopedLists[0];
    setProposalListId((current) => scopedLists.some((list) => list.id === current)
      ? current
      : (nextList?.id || ""));
  }, [boardId, activeBoardId, lists, boards]);

  useEffect(() => {
    if (mode !== "file_summary") return undefined;
    let cancelled = false;
    setFilesLoading(true);
    setFilesError("");
    setAvailableFiles([]);
    setSelectedFileId("");
    aiApi.files(boardId || null)
      .then((rows) => {
        if (!cancelled) {
          const usable = Array.isArray(rows) ? rows.filter(canSummarizeFile) : [];
          setAvailableFiles(usable);
          setSelectedFileId((current) => usable.some((file) => file.id === current) ? current : (usable[0]?.id || ""));
        }
      })
      .catch((requestError) => {
        if (!cancelled) setFilesError(requestError.message || "Could not load your accessible files.");
      })
      .finally(() => { if (!cancelled) setFilesLoading(false); });
    return () => { cancelled = true; };
  }, [mode, boardId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading]);

  useEffect(() => {
    if (proposalReviewOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    const panel = panelRef.current;
    document.body.style.overflow = "hidden";

    const getFocusable = () => panel?.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
    ) || [];
    const initialTargets = getFocusable();
    if (initialTargets.length) initialTargets[0].focus();
    else panel?.focus();

    const onKeyDown = (event) => {
      if (event.key === "Escape" && !loadingRef.current) {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== "Tab") return;
      const items = Array.from(getFocusable());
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

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown, true);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [proposalReviewOpen]);

  function resetScopedConversation() {
    conversationGeneration.current += 1;
    setMessages([]);
    setPrompt("");
    setError("");
    setPrivacyAcknowledged(false);
    setLoading(false);
  }

  async function submitPrompt(value = prompt) {
    const content = value.trim();
    if (!content || loading || !status?.enabled || !privacyAcknowledged) return;
    if (mode === "file_summary" && !selectedFileId) {
      setError("Select a clean UTF-8 text file before asking for a document summary.");
      return;
    }
    const requestGeneration = conversationGeneration.current;
    const history = messages.slice(-8).map(({ role, content: messageContent }) => ({
      role,
      content: messageContent.slice(0, 1800)
    }));
    setMessages((current) => [...current, { role: "user", content, mode }]);
    setPrompt("");
    setError("");
    setLoading(true);
    try {
      const result = await aiApi.ask({
        prompt: content,
        mode,
        board_id: boardId || null,
        acknowledged_data_sharing: privacyAcknowledged,
        file_id: mode === "file_summary" ? selectedFileId : null,
        history
      });
      if (requestGeneration !== conversationGeneration.current) return;
      setMessages((current) => [...current, {
        role: "assistant",
        content: result.answer,
        mode: result.mode,
        sources: result.sources || [],
        model: result.model,
        usage: result.usage,
        previewMode: result.preview_mode === true
      }]);
    } catch (requestError) {
      if (requestGeneration === conversationGeneration.current) {
        setError(requestError.message || "The assistant could not complete this request.");
      }
    } finally {
      if (requestGeneration === conversationGeneration.current) setLoading(false);
    }
  }

  async function refreshProposals() {
    const [items, events] = await Promise.all([aiApi.proposals(), aiApi.proposalAudit()]);
    const next = Array.isArray(items) ? items : [];
    setSavedProposals(next);
    setProposalAudit(Array.isArray(events) ? events : []);
    return next;
  }

  async function saveTaskProposal(tasks) {
    if (proposalSaving) return;
    const selectedList = lists.find((list) => list.id === proposalListId);
    if (!selectedList || (boardId && selectedList.board_id !== boardId)) {
      setProposalActionError("Choose a destination column in the selected project before saving this proposal.");
      setProposalReviewOpen(true);
      return;
    }

    setProposalSaving(true);
    setProposalActionError("");
    try {
      const result = await aiApi.createProposal({
        board_id: selectedList.board_id,
        target_list_id: selectedList.id,
        tasks: tasks.slice(0, 8).map((task) => {
          const estimate = Number(task.estimated_minutes);
          return {
            title: String(task.title || "").trim(),
            description: String(task.description || "").trim(),
            priority: ["low", "medium", "high", "urgent"].includes(String(task.priority || "").toLowerCase())
              ? String(task.priority).toLowerCase()
              : "medium",
            due_at: null,
            estimated_minutes: Number.isInteger(estimate) && estimate > 0 && estimate <= 100000 ? estimate : null,
            assignee_ids: [],
            source_refs: Array.isArray(task.source_refs) ? task.source_refs.filter((value) => typeof value === "string").slice(0, 8) : []
          };
        })
      });
      setSavedProposals((current) => [result, ...current.filter((item) => item.id !== result.id)]);
      setSelectedProposalId(result.id);
      setProposalReviewOpen(true);
    } catch (requestError) {
      setProposalActionError(requestError.message || "Could not save this proposal for review.");
      setProposalReviewOpen(true);
    } finally {
      setProposalSaving(false);
    }
  }

  async function applySavedProposal(proposalId) {
    if (proposalWorking) return;
    setProposalWorking(true);
    setProposalActionError("");
    let applied = false;
    try {
      await aiApi.applyProposal(proposalId);
      applied = true;
      // Tasks are committed before the follow-up reads happen. Refresh failure
      // must not make the UI claim that the write failed.
      await onTaskCreated?.();
    } catch (requestError) {
      setProposalActionError(applied
        ? "Tasks were created, but the workspace view could not be refreshed."
        : (requestError.message || "The proposal could not be applied."));
    }
    if (applied) {
      try {
        await refreshProposals();
      } catch (refreshError) {
        setProposalActionError(refreshError.message || "Tasks were created, but proposal history could not be refreshed.");
        try { await refreshProposals(); } catch {}
      }
    } else {
      try { await refreshProposals(); } catch {}
    }
    setProposalWorking(false);
  }

  async function rejectSavedProposal(proposalId) {
    if (proposalWorking) return;
    setProposalWorking(true);
    setProposalActionError("");
    try {
      await aiApi.rejectProposal(proposalId);
      await refreshProposals();
    } catch (requestError) {
      setProposalActionError(requestError.message || "The proposal could not be rejected.");
    } finally {
      setProposalWorking(false);
    }
  }

  const enabled = status?.enabled === true;
  const previewMode = status?.preview_mode === true;

  return (
    <div className="ai-panel-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !loading) onClose(); }}>
      <section className="ai-panel" role="dialog" aria-modal="true" aria-labelledby="ai-panel-title" ref={panelRef} tabIndex={-1}>
        <header className="ai-panel-header">
          <div className="ai-panel-brand">
            <span className="ai-panel-brand-icon"><BrainCircuit size={20} /></span>
            <div>
              <p className="eyebrow">CAMPUSFORGE INTELLIGENCE</p>
              <h2 id="ai-panel-title">AI workspace</h2>
              <span className="ai-panel-subtitle"><span className={enabled ? "ai-status-dot active" : "ai-status-dot"} /> {enabled ? previewMode ? "Local preview · no provider" : "Connected · permission-scoped" : "Not configured on this environment"}</span>
            </div>
          </div>
          <button className="ai-proposal-review-button" type="button" onClick={async () => { setProposalActionError(""); setProposalReviewOpen(true); try { await refreshProposals(); } catch (requestError) { setProposalActionError(requestError.message || "Saved proposals are unavailable."); } }} aria-label="Review saved task proposals"><ClipboardCheck size={14} /> Review proposals ({savedProposals.filter((item) => item.status === "pending").length})</button>
          <button className="ai-close-button" type="button" onClick={onClose} aria-label="Close AI assistant" disabled={loading}><X size={19} /></button>
        </header>

        <div className="ai-panel-controls">
          <div className="ai-mode-tabs" role="group" aria-label="Assistant mode">
            {MODES.filter((item) => availableModes.has(item.id)).map(({ id, label, icon: Icon }) => (
              <button key={id} className={"ai-mode-tab" + (mode === id ? " active" : "")} type="button" onClick={() => {
                if (mode === id) return;
                resetScopedConversation();
                setMode(id);
                setSelectedFileId("");
              }} aria-pressed={mode === id}>
                <Icon size={14} /><span>{label}</span>
              </button>
            ))}
          </div>
          <label className="ai-scope-select">
            <span>Context</span>
            <select
              aria-label="Choose project context"
              value={boardId}
              onChange={(event) => {
                const nextBoardId = event.target.value;
                if (nextBoardId === boardId) return;
                resetScopedConversation();
                setSelectedFileId("");
                setProposalListId("");
                setBoardId(nextBoardId);
              }}
            >
              <option value="">All accessible projects</option>
              {boards.map((board) => <option key={board.id} value={board.id}>{board.name}</option>)}
            </select>
          </label>
          {mode === "file_summary" && enabled && (
            <label className="ai-scope-select ai-file-target">
              <span>Document</span>
              <select
                value={selectedFileId}
                onChange={(event) => {
                  const nextFileId = event.target.value;
                  if (nextFileId === selectedFileId) return;
                  resetScopedConversation();
                  setSelectedFileId(nextFileId);
                }}
                aria-label="Choose a clean text document to summarize"
                disabled={filesLoading || availableFiles.length === 0}
              >
                <option value="">{filesLoading ? "Loading clean text files…" : "Choose a clean text file"}</option>
                {availableFiles.map((file) => (
                  <option key={file.id} value={file.id}>
                    {file.original_name} · {(Number(file.size_bytes) / 1024).toFixed(0)} KB
                  </option>
                ))}
              </select>
            </label>
          )}
          {["task_breakdown", "agent"].includes(mode) && enabled && (
            <label className="ai-scope-select ai-proposal-target">
              <span>Create in</span>
              <select value={proposalListId} onChange={(event) => setProposalListId(event.target.value)} aria-label="Choose where approved tasks should be created">
                <option value="">Choose a project column</option>
                {lists
                  .filter((list) => !boardId || list.board_id === boardId)
                  .map((list) => {
                    const boardName = boards.find((board) => board.id === list.board_id)?.name || "Project";
                    return <option key={list.id} value={list.id}>{boardName} · {list.name}</option>;
                  })}
              </select>
            </label>
          )}
        </div>

        {previewMode && (
          <div className="ai-preview-mode-note" role="status">
            <ShieldCheck size={14} />
            <span><strong>Deterministic preview mode.</strong> Uses rules and authorized CampusForge records on this API only. It is not a generative model; no third-party provider is called and no token usage is billed.</span>
          </div>
        )}
        <div className="ai-panel-content">
          {statusError && <div className="ai-inline-error" role="alert"><AlertCircle size={15} /> {statusError}</div>}
          {mode === "file_summary" && filesError && <div className="ai-inline-error" role="alert"><AlertCircle size={15} /> {filesError}</div>}
          {mode === "file_summary" && !filesLoading && !filesError && availableFiles.length === 0 && (
            <div className="ai-setup-note"><LockKeyhole size={14} /> No eligible file is available. Only clean, UTF-8 text files up to 128 KB can be summarized; PDFs and images are not supported.</div>
          )}

          {!enabled ? (
            <div className="ai-setup-state">
              <div className="ai-setup-icon"><Sparkles size={24} /></div>
              <h3>Give your team a smarter starting point</h3>
              <p>The assistant is safely disabled until an administrator configures a compatible AI endpoint and enables it on the API server.</p>
              <div className="ai-setup-checklist">
                <span><CheckCircle2 size={15} /> Provider credentials stay on the server</span>
                <span><CheckCircle2 size={15} /> Context is scoped to your access</span>
                <span><CheckCircle2 size={15} /> Suggestions never change project data</span>
              </div>
              <div className="ai-setup-note"><LockKeyhole size={14} /> No prompt or project data is sent to an AI provider while this feature is disabled.</div>
              <p className="ai-setup-help">On the Rust API server, configure <code>CAMPUSFORGE_AI_ENABLED=true</code>, <code>CAMPUSFORGE_AI_API_BASE_URL</code>, <code>CAMPUSFORGE_AI_API_KEY</code>, and <code>CAMPUSFORGE_AI_MODEL</code>. Use an HTTPS OpenAI-compatible chat-completions endpoint in hosted environments.</p>
            </div>
          ) : messages.length === 0 ? (
            <div className="ai-welcome-state">
              <span className="ai-welcome-icon"><Lightbulb size={21} /></span>
              <h3>What should we work through?</h3>
              <p>{modeDescription(mode, previewMode)}</p>
              <div className="ai-starter-list">
                {(MODE_STARTERS[mode] || STARTERS).map((starter) => (
                  <button type="button" className="ai-starter-button" key={starter.label} onClick={() => submitPrompt(starter.prompt)} disabled={loading}>
                    <span>{starter.label}</span><ArrowUpRight size={15} />
                  </button>
                ))}
              </div>
              <div className="ai-trust-note"><ShieldCheck size={14} /> Permission-scoped workspace context · Source references · Human-controlled actions</div>
            </div>
          ) : (
            <div className="ai-conversation" aria-live="polite">
              {messages.map((message, index) => (
                <article className={"ai-message ai-message-" + message.role} key={index}>
                  <div className="ai-message-avatar">{message.role === "assistant" ? <Sparkles size={15} /> : <span>You</span>}</div>
                  <div className="ai-message-main">
                    <div className="ai-message-label">{message.role === "assistant" ? message.previewMode ? "CampusForge preview assistant" : "CampusForge assistant" : "You"}</div>
                    {message.role === "assistant" ? <AssistantAnswer message={message} onSaveProposal={["task_breakdown", "agent"].includes(message.mode) ? saveTaskProposal : undefined} proposalSaving={proposalSaving} /> : <p className="ai-user-copy">{message.content}</p>}
                    {message.role === "assistant" && message.sources?.length > 0 && (
                      <div className="ai-citations">
                        <span className="ai-citations-label"><BookOpen size={12} /> Sources</span>
                        {message.sources.map((source) => (
                          <span className="ai-source-chip" key={source.reference} title={source.label}>
                            <strong>{source.reference}</strong> {source.label}
                          </span>
                        ))}
                      </div>
                    )}
                    {message.role === "assistant" && message.previewMode && (
                      <p className="ai-message-meta">Deterministic local preview · no external model call · no token usage</p>
                    )}
                    {message.role === "assistant" && !message.previewMode && message.usage && (
                      <p className="ai-message-meta">
                        {message.model} · {message.usage.prompt_tokens ?? "—"} input / {message.usage.completion_tokens ?? "—"} output tokens
                      </p>
                    )}
                  </div>
                </article>
              ))}
              {loading && <div className="ai-thinking"><LoaderCircle size={16} /> {mode === "agent" ? "Agent reviewing authorized workspace records…" : mode === "research" ? "Building an evidence-backed project brief…" : "Reviewing authorized project context…"}</div>}
              <div ref={endRef} />
            </div>
          )}
          {error && <div className="ai-inline-error" role="alert"><AlertCircle size={15} /> {error}</div>}
        </div>

        <footer className="ai-panel-footer">
          {enabled && (
            <label className="ai-data-consent">
              <input type="checkbox" checked={privacyAcknowledged} onChange={(event) => setPrivacyAcknowledged(event.target.checked)} />
              <span>{previewMode
                ? "I understand that my prompt and selected authorized records are processed inside the CampusForge preview API by a deterministic rules-based simulator. They are not sent to an external AI provider. Changing projects starts a fresh session and requires a new acknowledgement."
                : "I understand that my prompt, recent conversation, and the records selected by the chosen mode (projects/tasks, meeting notes, shared-channel messages, or the selected clean text file) will be sent to the configured AI provider. Changing projects starts a fresh conversation and requires a new acknowledgement."}</span>
            </label>
          )}
          <div className="ai-composer-wrap">
            <textarea
              value={prompt}
              onChange={(event) => setPrompt(event.target.value.slice(0, 2000))}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  submitPrompt();
                }
              }}
              placeholder={!enabled ? "AI is unavailable until server configuration is complete" : !privacyAcknowledged ? "Acknowledge the data-processing notice to begin…" : mode === "agent" ? "Describe the outcome you want your project agent to plan…" : mode === "research" ? "Ask an internal research question about your project…" : mode === "meeting_summary" ? "Inspect recorded meeting notes and action items…" : mode === "chat_summary" ? "Inspect recent shared-channel messages…" : mode === "file_summary" ? "Inspect the selected clean text document…" : previewMode ? "Try a local project summary or risk review…" : "Ask about tasks, priorities, or project risks…"}
              rows={2}
              maxLength={2000}
              disabled={!enabled || !privacyAcknowledged || loading}
              aria-label="Ask the CampusForge assistant"
            />
            <button className="ai-send-button" type="button" onClick={() => submitPrompt()} disabled={!enabled || !privacyAcknowledged || loading || !prompt.trim()} aria-label="Send prompt">
              {loading ? <LoaderCircle size={17} className="ai-spin" /> : <Send size={17} />}
            </button>
          </div>
          <div className="ai-footer-meta">
            <span><LockKeyhole size={12} /> Session-only conversation</span>
            <span>{prompt.length}/2000</span>
          </div>
          <p className="ai-disclaimer"><CircleHelp size={12} /> AI can make mistakes. Verify conclusions against cited records and avoid entering secrets or sensitive personal data.</p>
        </footer>
      </section>
      {proposalReviewOpen && (
        <ProposalReviewDrawer
          proposals={savedProposals}
          auditEvents={proposalAudit}
          selectedProposalId={selectedProposalId}
          onSelect={setSelectedProposalId}
          onClose={closeProposalReview}
          onApply={applySavedProposal}
          onReject={rejectSavedProposal}
          working={proposalWorking}
          error={proposalActionError}
        />
      )}
    </div>
  );
}
