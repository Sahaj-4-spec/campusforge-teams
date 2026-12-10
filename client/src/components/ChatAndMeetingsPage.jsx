import { memo, useEffect, useRef, useState } from "react";
import {
  Check, ChevronDown, FileText, ListChecks, MessageCircle, Mic, Pencil, Pin, Play,
  Plus, Send, Square, Trash2
} from "lucide-react";
import {
  chatApi, filesApi, meetingNotesApi, presenceApi,
  sendWorkspaceSocketMessage, subscribeWorkspaceSocket
} from "../lib/api.js";
import { VoiceChatControls } from "./VoiceChatControls.jsx";
import { formatVoiceMessageBody, parseVoiceMessageBody } from "../lib/voiceMessages.js";
import "../styles/voice-messages.css";

const displayDate = (value, options = { month: "short", day: "numeric" }) =>
  value ? new Intl.DateTimeFormat(undefined, options).format(new Date(value)) : "No date";

function PageHeading({ eyebrow, title, subtitle }) {
  return (
    <div className="feature-page-heading">
      <div>
        <p className="ref-eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="ref-subtitle">{subtitle}</p>
      </div>
    </div>
  );
}

function formatVoiceDuration(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  return Math.floor(safe / 60) + ":" + String(safe % 60).padStart(2, "0");
}

const VoiceMessagePlayer = memo(function VoiceMessagePlayer({ fileId, durationSeconds }) {
  const [audioUrl, setAudioUrl] = useState("");
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [audioError, setAudioError] = useState("");

  useEffect(() => () => {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
  }, [audioUrl]);

  async function loadAudio() {
    if (loadingAudio || audioUrl) return;
    setLoadingAudio(true);
    setAudioError("");
    try {
      const url = await filesApi.audioUrl(fileId);
      setAudioUrl(url);
    } catch (error) {
      setAudioError(error.message || "This voice message is unavailable.");
    } finally {
      setLoadingAudio(false);
    }
  }

  return (
    <div className="cf-voice-message-player">
      {audioUrl ? (
        <audio controls preload="none" src={audioUrl} aria-label={"Voice message, " + formatVoiceDuration(durationSeconds)} />
      ) : (
        <button type="button" className="cf-voice-load-button" onClick={loadAudio} disabled={loadingAudio}>
          <Play size={14} /> {loadingAudio ? "Loading voice message…" : "Play voice message"}
          <span>{formatVoiceDuration(durationSeconds)}</span>
        </button>
      )}
      {audioError && <small className="cf-voice-message-error" role="status">{audioError}</small>}
    </div>
  );
});

export function ChatAndMeetingsPage({ data, realtimeVersion = 0 }) {
  const [tab, setTab] = useState("chat");
  const [chatMode, setChatMode] = useState("team");
  const [boardId, setBoardId] = useState("");
  const [messages, setMessages] = useState([]);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [conversationId, setConversationId] = useState("");
  const [newDirectUserId, setNewDirectUserId] = useState("");
  const [pinnedMessages, setPinnedMessages] = useState([]);
  const [pinnedExpanded, setPinnedExpanded] = useState(false);
  const [notes, setNotes] = useState([]);
  const [message, setMessage] = useState("");
  const [mentionUserId, setMentionUserId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voicePreview, setVoicePreview] = useState(null);
  const [voiceSending, setVoiceSending] = useState(false);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const recordingChunksRef = useRef([]);
  const recordingTimerRef = useRef(null);
  const recordingStartedAtRef = useRef(0);
  const discardRecordingRef = useRef(false);
  const previewUrlRef = useRef("");
  const [editingMessageId, setEditingMessageId] = useState("");
  const [editingMessageBody, setEditingMessageBody] = useState("");
  const [noteForm, setNoteForm] = useState({ title: "", meeting_at: "", board_id: "", attendees: "", agenda: "", notes: "", action_items: "" });
  const [editingNoteId, setEditingNoteId] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [expandedNoteId, setExpandedNoteId] = useState("");
  const [actionItems, setActionItems] = useState([]);
  const [actionForm, setActionForm] = useState({ title: "", assigned_to: "", due_at: "", linked_task_id: "" });
  const [savingAction, setSavingAction] = useState(false);
  const [presenceUsers, setPresenceUsers] = useState([]);
  const [typingUserIds, setTypingUserIds] = useState([]);
  const chatRequestRef = useRef(0);
  const notesRequestRef = useRef(0);
  const notesRealtimeVersionRef = useRef(realtimeVersion);
  const chatAdmin = data.workspace_members?.find((member) => member.user_id === data.current_user_id)?.role;
  const canModerateChat = chatAdmin === "owner" || chatAdmin === "admin";

  function displayMentions(body) {
    return (body || "").replace(/@\{([0-9a-f-]{36})\}/gi, (_match, id) => {
      const user = data.users.find((row) => row.id === id);
      return "@" + (user?.full_name || "workspace member");
    });
  }

  async function loadChat() {
    const requestId = ++chatRequestRef.current;
    setLoading(true);
    setError("");
    try {
      if (chatMode === "team") {
        const [rows, pins] = await Promise.all([chatApi.list(boardId || null, null, 50), chatApi.pinned(boardId || null)]);
        if (requestId === chatRequestRef.current) {
          setMessages(rows || []);
          setHasOlderMessages((rows || []).length === 50);
          setPinnedMessages(pins || []);
          setConversations([]);
        }
      } else {
        const rows = await chatApi.directConversations();
        if (requestId !== chatRequestRef.current) return;
        setConversations(rows || []);
        const active = conversationId || rows?.[0]?.id || "";
        if (!conversationId && active) setConversationId(active);
        if (!active) {
          setMessages([]);
          setHasOlderMessages(false);
          return;
        }
        const dmRows = await chatApi.directMessages(active, null, 50);
        if (requestId === chatRequestRef.current) {
          setMessages(dmRows || []);
          setHasOlderMessages((dmRows || []).length === 50);
        }
      }
    } catch (requestError) {
      if (requestId === chatRequestRef.current) setError(requestError.message || "Could not load chat.");
    } finally {
      if (requestId === chatRequestRef.current) setLoading(false);
    }
  }

  async function loadOlderMessages() {
    if (!hasOlderMessages || loadingOlderMessages || messages.length === 0) return;
    setLoadingOlderMessages(true);
    setError("");
    try {
      const before = messages[0].created_at;
      const rows = chatMode === "team"
        ? await chatApi.list(boardId || null, before, 50)
        : await chatApi.directMessages(conversationId, before, 50);
      setMessages((current) => [...(rows || []), ...current]);
      setHasOlderMessages((rows || []).length === 50);
    } catch (requestError) {
      setError(requestError.message || "Could not load older messages.");
    } finally {
      setLoadingOlderMessages(false);
    }
  }

  async function loadNotes() {
    const requestId = ++notesRequestRef.current;
    setLoading(true);
    setError("");
    try {
      const rows = await meetingNotesApi.list();
      if (requestId === notesRequestRef.current) setNotes(rows || []);
    } catch (requestError) {
      if (requestId === notesRequestRef.current) setError(requestError.message || "Could not load meeting notes.");
    } finally {
      if (requestId === notesRequestRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (tab === "chat") loadChat();
    else loadNotes();
    return () => {
      chatRequestRef.current += 1;
      notesRequestRef.current += 1;
    };
  }, [tab, chatMode, boardId, conversationId]);

  useEffect(() => {
    if (tab !== "notes") {
      notesRealtimeVersionRef.current = realtimeVersion;
      return;
    }
    if (notesRealtimeVersionRef.current === realtimeVersion) return;
    notesRealtimeVersionRef.current = realtimeVersion;
    loadNotes();
  }, [tab, realtimeVersion]);

  useEffect(() => {
    if (tab !== "chat") return undefined;
    let stopped = false;
    const refreshPresence = () => {
      presenceApi.list().then((rows) => {
        if (!stopped) setPresenceUsers(rows || []);
      }).catch(() => {});
    };
    refreshPresence();
    const typingTimers = new Map();
    const unsubscribe = subscribeWorkspaceSocket((payload) => {
      if (payload.type !== "workspace_event" || !payload.event) return;
      const event = payload.event;
      if (event.event_type === "presence_joined" || event.event_type === "presence_left") {
        refreshPresence();
      }
      const teamMessageEvents = new Set(["chat_message_created", "chat_message_updated", "chat_message_deleted"]);
      const directMessageEvents = new Set(["direct_message_created", "direct_message_updated", "direct_message_deleted"]);
      const relevantTeamMessage = chatMode === "team" && teamMessageEvents.has(event.event_type) &&
        (event.board_id || null) === (boardId || null);
      const relevantDirectMessage = chatMode === "direct" && directMessageEvents.has(event.event_type);
      if (tab === "chat" && (relevantTeamMessage || relevantDirectMessage)) {
        loadChat();
      }
      if (event.event_type === "typing_indicator" &&
          event.actor_user_id !== data.current_user_id &&
          chatMode === "team" &&
          (event.board_id || null) === (boardId || null)) {
        const userId = event.actor_user_id;
        if (userId) {
          setTypingUserIds((ids) => ids.includes(userId) ? ids : [...ids, userId]);
          if (typingTimers.has(userId)) window.clearTimeout(typingTimers.get(userId));
          typingTimers.set(userId, window.setTimeout(() => {
            setTypingUserIds((ids) => ids.filter((id) => id !== userId));
            typingTimers.delete(userId);
          }, 3500));
        }
      }
    });
    return () => {
      stopped = true;
      unsubscribe();
      typingTimers.forEach((timer) => window.clearTimeout(timer));
      typingTimers.clear();
    };
  }, [tab, chatMode, boardId, conversationId, data.current_user_id]);

  async function startDirectConversation(userId) {
    if (!userId) return;
    setError("");
    try {
      const row = await chatApi.openDirect(userId);
      setChatMode("direct");
      setConversationId(row.id);
      setNewDirectUserId("");
      setTab("chat");
    } catch (requestError) {
      setError(requestError.message || "Could not open direct conversation.");
    }
  }

  function appendMessageOnce(sent) {
    setMessages((current) => current.some((row) => row.id === sent.id)
      ? current
      : [...current, sent].slice(-100));
  }

  async function sendMessage(event) {
    event.preventDefault();
    if (!message.trim() || sending) return;
    const body = message.trim();
    setSending(true);
    setError("");
    try {
      const sent = chatMode === "direct"
        ? await chatApi.sendDirect(conversationId, body)
        : await chatApi.send({ board_id: boardId || null, body });
      appendMessageOnce(sent);
      if (chatMode === "direct") {
        setConversations((rows) => rows.map((row) => row.id === conversationId
          ? { ...row, last_message: body, updated_at: sent.created_at }
          : row).sort((left, right) => new Date(right.updated_at) - new Date(left.updated_at)));
      }
      setMessage("");
      setMentionUserId("");
    } catch (requestError) {
      setError(requestError.message || "Could not send message.");
    } finally {
      setSending(false);
    }
  }

  function clearVoicePreview() {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = "";
    setVoicePreview(null);
  }

  function stopVoiceRecording() {
    if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
    recordingTimerRef.current = null;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try { recorder.stop(); } catch {}
    }
    setVoiceRecording(false);
  }

  function cancelVoiceRecording() {
    discardRecordingRef.current = true;
    stopVoiceRecording();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recordingChunksRef.current = [];
    setRecordingSeconds(0);
    clearVoicePreview();
  }

  async function startVoiceRecording() {
    if (voiceRecording || voiceSending) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof window.MediaRecorder === "undefined") {
      setError("Voice recording is not supported in this browser. Try a current browser over HTTPS.");
      return;
    }

    setError("");
    clearVoicePreview();
    let acquiredStream = null;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      });
      acquiredStream = stream;
      const candidates = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg;codecs=opus"
      ];
      const mimeType = candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      streamRef.current = stream;
      recorderRef.current = recorder;
      recordingChunksRef.current = [];
      recordingStartedAtRef.current = Date.now();
      discardRecordingRef.current = false;
      recorder.ondataavailable = (event) => {
        if (event.data?.size) recordingChunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        discardRecordingRef.current = true;
        setError("The microphone recording was interrupted. Please try again.");
        stopVoiceRecording();
      };
      recorder.onstop = () => {
        const duration = Math.max(1, Math.min(90, Math.round((Date.now() - recordingStartedAtRef.current) / 1000)));
        const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType || mimeType || "audio/webm" });
        recordingChunksRef.current = [];
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setVoiceRecording(false);
        setRecordingSeconds(duration);
        if (discardRecordingRef.current) {
          discardRecordingRef.current = false;
          return;
        }
        if (!blob.size) {
          setError("No audio was captured. Check microphone permission and try again.");
          return;
        }
        const url = URL.createObjectURL(blob);
        previewUrlRef.current = url;
        setVoicePreview({ blob, url, durationSeconds: duration });
      };
      recorder.start(250);
      setRecordingSeconds(0);
      setVoiceRecording(true);
      recordingTimerRef.current = window.setInterval(() => {
        const elapsed = Math.min(90, Math.floor((Date.now() - recordingStartedAtRef.current) / 1000));
        setRecordingSeconds(elapsed);
        if (elapsed >= 90 && recorder.state === "recording") stopVoiceRecording();
      }, 1000);
    } catch (requestError) {
      (streamRef.current || acquiredStream)?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      recorderRef.current = null;
      setVoiceRecording(false);
      setError(requestError.message || "Could not access the microphone. Check browser permissions.");
    }
  }

  async function sendVoiceMessage() {
    if (!voicePreview || voiceSending || (chatMode === "direct" && !conversationId)) return;
    setVoiceSending(true);
    setError("");
    let uploadedFile = null;
    try {
      const mime = voicePreview.blob.type || "audio/webm";
      const extension = mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "mp4" : "webm";
      const randomName = globalThis.crypto?.randomUUID?.() || (Date.now() + "-" + Math.random().toString(36).slice(2));
      const form = new FormData();
      form.append("purpose", "voice_message");
      if (chatMode === "team" && boardId) form.append("board_id", boardId);
      form.append("file", voicePreview.blob, "campusforge-voice-" + randomName + "." + extension);
      uploadedFile = await filesApi.upload(form);
      const body = formatVoiceMessageBody(uploadedFile.id, voicePreview.durationSeconds);
      const sent = chatMode === "direct"
        ? await chatApi.sendDirect(conversationId, body)
        : await chatApi.send({ board_id: boardId || null, body });
      setMessages((current) => [...current, sent].slice(-100));
      if (chatMode === "direct") {
        setConversations((rows) => rows.map((row) => row.id === conversationId
          ? { ...row, last_message: "Voice message", updated_at: sent.created_at }
          : row).sort((left, right) => new Date(right.updated_at) - new Date(left.updated_at)));
      }
      clearVoicePreview();
    } catch (requestError) {
      if (uploadedFile?.id) {
        try { await filesApi.remove(uploadedFile.id); } catch {}
      }
      setError(requestError.message || "Could not send the voice message.");
    } finally {
      setVoiceSending(false);
    }
  }

  function insertMention(userId) {
    if (!userId) return;
    setMessage((current) => (current ? current + " " : "") + "@{" + userId + "} ");
    setMentionUserId("");
  }

  async function saveMessageEdit(messageId) {
    if (!editingMessageBody.trim()) return;
    try {
      await chatApi.edit(messageId, editingMessageBody.trim());
      setEditingMessageId("");
      setEditingMessageBody("");
      await loadChat();
    } catch (requestError) { setError(requestError.message || "Could not edit message."); }
  }

  async function deleteMessage(row) {
    if (!window.confirm("Delete this message?")) return;
    try { await chatApi.remove(row.id); await loadChat(); }
    catch (requestError) { setError(requestError.message || "Could not delete message."); }
  }

  async function togglePin(row) {
    try {
      await chatApi.pin(row.id, !row.is_pinned);
      await loadChat();
    } catch (requestError) { setError(requestError.message || "Could not update pinned message."); }
  }

  function resetNoteForm() {
    setNoteForm({ title: "", meeting_at: "", board_id: "", attendees: "", agenda: "", notes: "", action_items: "" });
    setEditingNoteId("");
  }

  async function saveNote(event) {
    event.preventDefault();
    if (!noteForm.title.trim()) return;
    setSavingNote(true);
    setError("");
    try {
      const payload = {
        ...noteForm,
        board_id: noteForm.board_id || null,
        meeting_at: noteForm.meeting_at ? new Date(noteForm.meeting_at).toISOString() : null
      };
      if (editingNoteId) await meetingNotesApi.update(editingNoteId, payload);
      else await meetingNotesApi.create(payload);
      resetNoteForm();
      await loadNotes();
    } catch (requestError) { setError(requestError.message || "Could not save meeting notes."); }
    finally { setSavingNote(false); }
  }

  function editNote(note) {
    let meetingAt = "";
    if (note.meeting_at) {
      const parsed = new Date(note.meeting_at);
      meetingAt = new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    }
    setEditingNoteId(note.id);
    setNoteForm({
      title: note.title, meeting_at: meetingAt, board_id: note.board_id || "",
      attendees: note.attendees || "", agenda: note.agenda || "", notes: note.notes || "", action_items: note.action_items || ""
    });
    setExpandedNoteId(note.id);
  }

  async function deleteNote(note) {
    if (!window.confirm("Delete meeting notes for " + note.title + "?")) return;
    try {
      await meetingNotesApi.remove(note.id);
      if (editingNoteId === note.id) resetNoteForm();
      if (expandedNoteId === note.id) setExpandedNoteId("");
      await loadNotes();
    } catch (requestError) { setError(requestError.message || "Could not delete meeting notes."); }
  }

  async function toggleNoteActions(note) {
    if (expandedNoteId === note.id) {
      setExpandedNoteId("");
      return;
    }
    setExpandedNoteId(note.id);
    setActionForm({ title: "", assigned_to: "", due_at: "", linked_task_id: "" });
    try {
      setActionItems(await meetingNotesApi.actionItems(note.id));
    } catch (requestError) { setError(requestError.message || "Could not load meeting action items."); }
  }

  async function createActionItem(event, note) {
    event.preventDefault();
    if (!actionForm.title.trim()) return;
    setSavingAction(true);
    try {
      await meetingNotesApi.createActionItem(note.id, {
        title: actionForm.title.trim(),
        assigned_to: actionForm.assigned_to || null,
        due_at: actionForm.due_at ? new Date(actionForm.due_at + "T23:59").toISOString() : null,
        linked_task_id: actionForm.linked_task_id || null
      });
      setActionForm({ title: "", assigned_to: "", due_at: "", linked_task_id: "" });
      setActionItems(await meetingNotesApi.actionItems(note.id));
    } catch (requestError) { setError(requestError.message || "Could not create action item."); }
    finally { setSavingAction(false); }
  }

  async function toggleActionItem(item) {
    try {
      await meetingNotesApi.updateActionItem(item.id, {
        title: item.title, assigned_to: item.assigned_to, due_at: item.due_at,
        linked_task_id: item.linked_task_id, is_done: !item.is_done
      });
      setActionItems((rows) => rows.map((row) => row.id === item.id ? { ...row, is_done: !row.is_done } : row));
    } catch (requestError) { setError(requestError.message || "Could not update action item."); }
  }

  async function removeActionItem(item) {
    try {
      await meetingNotesApi.removeActionItem(item.id);
      setActionItems((rows) => rows.filter((row) => row.id !== item.id));
    } catch (requestError) { setError(requestError.message || "Could not remove action item."); }
  }

  const activeConversation = conversations.find((row) => row.id === conversationId);

  useEffect(() => () => {
    if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
    discardRecordingRef.current = true;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try { recorder.stop(); } catch {}
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, []);

  useEffect(() => {
    cancelVoiceRecording();
  }, [chatMode, boardId, conversationId]);

  return (
    <div className="feature-page">
      <PageHeading eyebrow="TEAM CONVERSATIONS" title="Chat & meeting notes" subtitle="Workspace chat, direct messages, pinned updates, meeting decisions and assigned action items." />
      <section className="ref-panel feature-collaboration-panel">
        <div className="feature-collab-toolbar">
          <div className="feature-segmented">
            <button type="button" className={tab === "chat" ? "selected" : ""} onClick={() => setTab("chat")}><MessageCircle size={14} /> Chat</button>
            <button type="button" className={tab === "notes" ? "selected" : ""} onClick={() => setTab("notes")}><FileText size={14} /> Meeting notes</button>
          </div>
          {tab === "chat" && <div className="feature-chat-toolbar-controls">
            <div className="feature-segmented">
              <button type="button" className={chatMode === "team" ? "selected" : ""} onClick={() => setChatMode("team")}>Team channels</button>
              <button type="button" className={chatMode === "direct" ? "selected" : ""} onClick={() => setChatMode("direct")}>Direct messages</button>
            </div>
            {chatMode === "team" ? <select value={boardId} onChange={(event) => setBoardId(event.target.value)} aria-label="Choose chat channel"><option value="">General workspace</option>{data.boards.map((board) => <option value={board.id} key={board.id}>{board.name}</option>)}</select> : <>
              <select value={newDirectUserId} onChange={(event) => startDirectConversation(event.target.value)} aria-label="Start a direct message"><option value="">Start direct message…</option>{data.users.filter((user) => user.id !== data.current_user_id).map((user) => <option key={user.id} value={user.id}>{user.full_name}</option>)}</select>
              {conversations.length > 0 && <select value={conversationId} onChange={(event) => setConversationId(event.target.value)} aria-label="Choose direct conversation">{conversations.map((row) => <option key={row.id} value={row.id}>{row.other_name}</option>)}</select>}
            </>}
          </div>}
        </div>
        {error && <p className="auth-error" role="alert">{error}</p>}
        {tab === "chat" ? (
          <div className="feature-chat">
            {chatMode === "team" && <section className="feature-pinned-panel">
              <button className="feature-pinned-heading" type="button" onClick={() => setPinnedExpanded((value) => !value)}><Pin size={14} /> Pinned announcements ({pinnedMessages.length}) <ChevronDown size={15} /></button>
              {pinnedExpanded && (pinnedMessages.length ? pinnedMessages.map((row) => <p key={row.id}><strong>{row.author_name}:</strong> {parseVoiceMessageBody(row.body) ? "Voice message" : displayMentions(row.body)}</p>) : <p className="feature-muted">No pinned messages in this channel yet.</p>)}
            </section>}
            {chatMode === "direct" && activeConversation && <p className="feature-muted">Private conversation with {activeConversation.other_name}. Only the two participants can read these messages.</p>}
            {chatMode === "direct" && activeConversation && <VoiceChatControls enabled={tab === "chat"} conversationId={conversationId} peerUserId={activeConversation.other_user_id} peerName={activeConversation.other_name} currentUserId={data.current_user_id} />}
            {chatMode === "team" && <div className="feature-presence-strip"><span className="feature-presence-indicator" /> {presenceUsers.length} online</div>}
            {typingUserIds.length > 0 && <p className="feature-typing-indicator">{typingUserIds.map((id) => data.users.find((user) => user.id === id)?.full_name || "A teammate").join(", ")} {typingUserIds.length === 1 ? "is" : "are"} typing…</p>}
            <div className="feature-chat-messages">
              {hasOlderMessages && <button className="secondary-button feature-load-older" type="button" onClick={loadOlderMessages} disabled={loadingOlderMessages}>{loadingOlderMessages ? "Loading older messages…" : "Load older messages"}</button>}
              {loading ? <p className="feature-muted">Loading conversation…</p> : messages.length ? messages.map((row) => {
                const isOwn = row.author_id === data.current_user_id;
                const canDelete = isOwn || (chatMode === "team" && canModerateChat);
                const canPin = chatMode === "team" && (isOwn || canModerateChat);
                return <article className={"feature-chat-message" + (row.deleted_at ? " is-deleted" : "")} key={row.id}>
                  <span className="ref-avatar">{(row.author_name || "M").split(/\s+/).map((part) => part[0]).slice(0,2).join("").toUpperCase()}</span>
                  <div className="feature-chat-message-body">
                    <div className="feature-chat-meta"><strong>{row.author_name}</strong><time>{displayDate(row.created_at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}{row.edited_at ? " · edited" : ""}</time>{row.is_pinned && <span className="feature-pinned-badge"><Pin size={11} /> Pinned</span>}</div>
                    {editingMessageId === row.id ? <div className="feature-message-edit"><textarea rows={2} value={editingMessageBody} onChange={(event) => setEditingMessageBody(event.target.value)} maxLength={4000} /><div><button type="button" className="secondary-button" onClick={() => setEditingMessageId("")}>Cancel</button><button type="button" className="ref-primary-button" onClick={() => saveMessageEdit(row.id)}>Save</button></div></div> : parseVoiceMessageBody(row.body) ? <VoiceMessagePlayer fileId={parseVoiceMessageBody(row.body).fileId} durationSeconds={parseVoiceMessageBody(row.body).durationSeconds} /> : <p>{displayMentions(row.body)}</p>}
                    {!row.body?.includes("This message was deleted") && editingMessageId !== row.id && <div className="feature-message-actions">
                      {isOwn && !parseVoiceMessageBody(row.body) && <button type="button" onClick={() => { setEditingMessageId(row.id); setEditingMessageBody(row.body); }}><Pencil size={12} /> Edit</button>}
                      {canDelete && <button type="button" onClick={() => deleteMessage(row)}><Trash2 size={12} /> Delete</button>}
                      {canPin && <button type="button" onClick={() => togglePin(row)}><Pin size={12} /> {row.is_pinned ? "Unpin" : "Pin"}</button>}
                    </div>}
                  </div>
                </article>;
              }) : <div className="feature-empty"><MessageCircle size={24} /><strong>{chatMode === "direct" && !activeConversation ? "Choose a teammate" : "No messages yet"}</strong><span>{chatMode === "direct" && !activeConversation ? "Start a private conversation from the member selector." : "Start a conversation with your team."}</span></div>}
            </div>
            <form className={"feature-chat-composer" + (chatMode === "direct" ? " is-direct" : "")} onSubmit={sendMessage}>
              {chatMode === "team" && <div className="feature-chat-compose-tools">
                <select value={mentionUserId} onChange={(event) => insertMention(event.target.value)} aria-label="Mention a teammate"><option value="">Mention teammate…</option>{data.users.filter((user) => user.id !== data.current_user_id).map((user) => <option key={user.id} value={user.id}>{user.full_name}</option>)}</select>
                <small>Mentions notify the selected team member.</small>
              </div>}
              <div className="cf-chat-voice-composer">
                {voiceRecording ? (
                  <div className="cf-chat-recording-state"><span className="cf-chat-recording-dot" /><strong>Recording {formatVoiceDuration(recordingSeconds)}</strong><button type="button" className="cf-chat-voice-stop" onClick={stopVoiceRecording}><Square size={13} /> Finish</button><button type="button" className="cf-chat-voice-cancel" onClick={cancelVoiceRecording}>Cancel</button></div>
                ) : voicePreview ? (
                  <div className="cf-chat-voice-preview"><audio controls preload="metadata" src={voicePreview.url} /><span>{formatVoiceDuration(voicePreview.durationSeconds)}</span><button type="button" className="cf-chat-voice-cancel" onClick={clearVoicePreview} disabled={voiceSending}>Discard</button><button type="button" className="ref-primary-button" onClick={sendVoiceMessage} disabled={voiceSending}><Send size={14} /> {voiceSending ? "Sending…" : "Send voice"}</button></div>
                ) : (
                  <button type="button" className="cf-chat-voice-record" onClick={startVoiceRecording} disabled={voiceSending || (chatMode === "direct" && !conversationId)}><Mic size={15} /> Record voice message</button>
                )}
                <small>Voice messages are limited to 90 seconds and remain private to this chat.</small>
              </div>
              <div><input value={message} onChange={(event) => { setMessage(event.target.value); if (chatMode === "team") sendWorkspaceSocketMessage({ type: "typing", board_id: boardId || null }); }} placeholder={chatMode === "direct" ? "Write a private message…" : "Write a message to your team…"} maxLength={4000} /><button className="ref-primary-button" type="submit" disabled={!message.trim() || sending || (chatMode === "direct" && !conversationId)}><Send size={15} /> Send</button></div>
            </form>
          </div>
        ) : (
          <div className="feature-notes">
            <form className="feature-form feature-note-form" onSubmit={saveNote}>
              <h3><Plus size={16} /> {editingNoteId ? "Edit meeting notes" : "New meeting notes"}</h3>
              <label>Meeting title<input value={noteForm.title} onChange={(e) => setNoteForm({ ...noteForm, title: e.target.value })} placeholder="Weekly project sync" maxLength={180} required /></label>
              <div className="feature-form-grid"><label>Date and time<input type="datetime-local" value={noteForm.meeting_at} onChange={(e) => setNoteForm({ ...noteForm, meeting_at: e.target.value })} /></label><label>Project<select value={noteForm.board_id} onChange={(e) => setNoteForm({ ...noteForm, board_id: e.target.value })}><option value="">Workspace-wide</option>{data.boards.map((board) => <option key={board.id} value={board.id}>{board.name}</option>)}</select></label></div>
              <label>Attendees<input value={noteForm.attendees} onChange={(e) => setNoteForm({ ...noteForm, attendees: e.target.value })} placeholder="Team members" maxLength={1000} /></label>
              <label>Agenda<textarea rows={2} value={noteForm.agenda} onChange={(e) => setNoteForm({ ...noteForm, agenda: e.target.value })} placeholder="Topics to discuss…" maxLength={12000} /></label>
              <label>Discussion notes<textarea rows={3} value={noteForm.notes} onChange={(e) => setNoteForm({ ...noteForm, notes: e.target.value })} placeholder="Decisions and discussion…" maxLength={12000} /></label>
              <label>Legacy action summary (optional)<textarea rows={2} value={noteForm.action_items} onChange={(e) => setNoteForm({ ...noteForm, action_items: e.target.value })} placeholder="Short summary…" maxLength={12000} /></label>
              <div className="feature-form-actions">{editingNoteId && <button className="secondary-button" type="button" onClick={resetNoteForm}>Cancel edit</button>}<button className="ref-primary-button" type="submit" disabled={savingNote}>{savingNote ? "Saving…" : editingNoteId ? "Update meeting notes" : "Save meeting notes"}</button></div>
            </form>
            <div className="feature-note-list">
              <h3>Saved notes</h3>
              {loading ? <p className="feature-muted">Loading meeting notes…</p> : notes.length ? notes.map((note) => <article className="feature-note-card" key={note.id}>
                <div className="feature-note-card-head"><div><strong>{note.title}</strong><small>{note.meeting_at ? displayDate(note.meeting_at, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "No date set"}</small></div><div className="feature-note-actions"><button className="feature-icon-button" type="button" onClick={() => editNote(note)} aria-label={"Edit " + note.title}><Pencil size={15} /></button><button className="feature-icon-button feature-danger-button" type="button" onClick={() => deleteNote(note)} aria-label={"Delete " + note.title}><Trash2 size={15} /></button></div></div>
                {note.agenda && <p><b>Agenda:</b> {note.agenda}</p>}{note.notes && <p><b>Notes:</b> {note.notes}</p>}{note.action_items && <p><b>Action summary:</b> {note.action_items}</p>}
                <button className="feature-action-toggle" type="button" onClick={() => toggleNoteActions(note)}><ListChecks size={14} /> {expandedNoteId === note.id ? "Hide action items" : "Manage action items"}</button>
                {expandedNoteId === note.id && <div className="feature-action-items">
                  {actionItems.map((item) => <div className="feature-action-item" key={item.id}>
                    <label><input type="checkbox" checked={item.is_done} onChange={() => toggleActionItem(item)} /><span className={item.is_done ? "is-done" : ""}>{item.title}</span></label>
                    <small>{item.assigned_to ? data.users.find((user) => user.id === item.assigned_to)?.full_name || "Assigned member" : "Unassigned"}{item.due_at ? " · due " + displayDate(item.due_at) : ""}{item.linked_task_id ? " · linked task" : ""}</small>
                    <button className="feature-icon-button feature-danger-button" type="button" onClick={() => removeActionItem(item)} aria-label="Delete action item"><Trash2 size={13} /></button>
                  </div>)}
                  <form className="feature-action-form" onSubmit={(event) => createActionItem(event, note)}>
                    <label>Action title<input value={actionForm.title} onChange={(event) => setActionForm({ ...actionForm, title: event.target.value })} placeholder="Prepare presentation draft" maxLength={500} required /></label>
                    <div className="feature-form-grid"><label>Owner<select value={actionForm.assigned_to} onChange={(event) => setActionForm({ ...actionForm, assigned_to: event.target.value })}><option value="">Unassigned</option>{data.users.map((user) => <option key={user.id} value={user.id}>{user.full_name}</option>)}</select></label><label>Due date<input type="date" value={actionForm.due_at} onChange={(event) => setActionForm({ ...actionForm, due_at: event.target.value })} /></label></div>
                    <label>Link to task (optional)<select value={actionForm.linked_task_id} onChange={(event) => setActionForm({ ...actionForm, linked_task_id: event.target.value })}><option value="">No linked task</option>{data.tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label>
                    <button className="secondary-button" type="submit" disabled={savingAction || !actionForm.title.trim()}>{savingAction ? "Adding…" : "Add action item"}</button>
                  </form>
                </div>}
              </article>) : <p className="feature-muted">No meeting notes have been saved yet.</p>}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

