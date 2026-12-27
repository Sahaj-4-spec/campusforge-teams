import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Phone, PhoneOff, Volume2 } from "lucide-react";
import { sendWorkspaceSocketMessage, subscribeWorkspaceSocket } from "../lib/api.js";
import "../styles/voice-chat.css";

const EMPTY_CALL = {
  status: "idle",
  callId: "",
  conversationId: "",
  peerUserId: "",
  peerName: "",
  offer: null,
  muted: false,
  message: ""
};
const ACTIVE_CALL_STATES = new Set(["calling", "incoming", "connecting", "connected", "reconnecting"]);
const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" }
];

function createCallId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return "call-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

function sendVoiceSignal(call, kind, signal = null) {
  return sendWorkspaceSocketMessage({
    type: "voice_signal",
    conversation_id: call.conversationId,
    recipient_user_id: call.peerUserId,
    call_id: call.callId,
    kind,
    signal
  });
}

export function VoiceChatControls({
  enabled,
  conversationId,
  peerUserId,
  peerName,
  currentUserId
}) {
  const [call, setCall] = useState(EMPTY_CALL);
  const [remoteStream, setRemoteStream] = useState(null);
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const callRef = useRef(EMPTY_CALL);
  const contextRef = useRef({ enabled, conversationId, peerUserId, peerName, currentUserId });
  const handlerRef = useRef(null);
  const peerConnectionRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const remoteCandidatesRef = useRef([]);
  const localCandidatesRef = useRef([]);
  const localSignalReadyRef = useRef(false);
  const ringTimerRef = useRef(null);
  const disconnectTimerRef = useRef(null);

  contextRef.current = { enabled, conversationId, peerUserId, peerName, currentUserId };

  function updateCall(next) {
    const value = typeof next === "function" ? next(callRef.current) : next;
    callRef.current = value;
    setCall(value);
    return value;
  }

  function clearTimers() {
    if (ringTimerRef.current) window.clearTimeout(ringTimerRef.current);
    if (disconnectTimerRef.current) window.clearTimeout(disconnectTimerRef.current);
    ringTimerRef.current = null;
    disconnectTimerRef.current = null;
  }

  function releaseMedia() {
    const pc = peerConnectionRef.current;
    peerConnectionRef.current = null;
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
    }
    const localStream = localStreamRef.current;
    localStreamRef.current = null;
    localStream?.getTracks().forEach((track) => track.stop());
    remoteCandidatesRef.current = [];
    localCandidatesRef.current = [];
    localSignalReadyRef.current = false;
    setRemoteStream(null);
    setAudioPlaybackBlocked(false);
    if (remoteAudioRef.current) {
      remoteAudioRef.current.pause();
      remoteAudioRef.current.srcObject = null;
    }
  }

  function finishCall(message, status = "ended") {
    clearTimers();
    releaseMedia();
    updateCall({ ...EMPTY_CALL, status, message });
  }

  function flushLocalCandidates() {
    localSignalReadyRef.current = true;
    const pending = localCandidatesRef.current.splice(0);
    for (const candidate of pending) {
      const active = callRef.current;
      if (active.callId && !sendVoiceSignal(active, "ice", candidate)) {
        updateCall((current) => ({ ...current, message: "Signalling connection lost. Reconnect and try again." }));
      }
    }
  }

  async function flushRemoteCandidates() {
    const pc = peerConnectionRef.current;
    if (!pc?.remoteDescription) return;
    const pending = remoteCandidatesRef.current.splice(0);
    for (const candidate of pending) {
      try { await pc.addIceCandidate(candidate); } catch { /* A stale candidate is safely ignored. */ }
    }
  }

  function createPeerConnection() {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    peerConnectionRef.current = pc;
    localCandidatesRef.current = [];
    localSignalReadyRef.current = false;

    pc.onicecandidate = (event) => {
      if (!event.candidate || peerConnectionRef.current !== pc) return;
      const candidate = event.candidate.toJSON ? event.candidate.toJSON() : event.candidate;
      if (!localSignalReadyRef.current) {
        localCandidatesRef.current.push(candidate);
        return;
      }
      const active = callRef.current;
      if (active.callId && !sendVoiceSignal(active, "ice", candidate)) {
        updateCall((current) => ({ ...current, message: "The real-time connection was interrupted." }));
      }
    };

    pc.ontrack = (event) => {
      const stream = event.streams?.[0] || new MediaStream([event.track]);
      setRemoteStream(stream);
    };

    pc.onconnectionstatechange = () => {
      if (peerConnectionRef.current !== pc) return;
      if (pc.connectionState === "connected") {
        if (disconnectTimerRef.current) window.clearTimeout(disconnectTimerRef.current);
        disconnectTimerRef.current = null;
        updateCall((current) => ({ ...current, status: "connected", message: "Voice call connected" }));
      } else if (pc.connectionState === "disconnected") {
        updateCall((current) => ({ ...current, status: "reconnecting", message: "Reconnecting audio…" }));
        if (!disconnectTimerRef.current) {
          disconnectTimerRef.current = window.setTimeout(() => {
            if (peerConnectionRef.current === pc && pc.connectionState === "disconnected") {
              const active = callRef.current;
              if (active.callId) sendVoiceSignal(active, "hangup");
              finishCall("Connection was lost. Check your network.", "error");
            }
          }, 10_000);
        }
      } else if (pc.connectionState === "failed") {
        const active = callRef.current;
        if (active.callId) sendVoiceSignal(active, "hangup");
        finishCall("Could not connect. This network may require a TURN relay.", "error");
      }
    };
    return pc;
  }

  async function requestMicrophone() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone access needs a supported browser and a secure HTTPS connection.");
    }
    return navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      },
      video: false
    });
  }

  async function startCall() {
    const context = contextRef.current;
    if (!context.enabled || !context.conversationId || !context.peerUserId) return;
    if (ACTIVE_CALL_STATES.has(callRef.current.status)) return;

    const initialCall = {
      ...EMPTY_CALL,
      status: "calling",
      callId: createCallId(),
      conversationId: context.conversationId,
      peerUserId: context.peerUserId,
      peerName: context.peerName,
      message: "Allow microphone access to start the call."
    };
    updateCall(initialCall);

    try {
      const stream = await requestMicrophone();
      if (callRef.current.callId !== initialCall.callId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      localStreamRef.current = stream;
      const pc = createPeerConnection();
      stream.getAudioTracks().forEach((track) => pc.addTrack(track, stream));

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const localDescription = pc.localDescription?.toJSON
        ? pc.localDescription.toJSON()
        : pc.localDescription;
      if (!sendVoiceSignal(callRef.current, "offer", localDescription)) {
        throw new Error("The workspace connection is offline. Reconnect before calling.");
      }
      flushLocalCandidates();
      updateCall((current) => ({ ...current, status: "calling", message: "Calling " + current.peerName + "…" }));

      ringTimerRef.current = window.setTimeout(() => {
        const active = callRef.current;
        if (active.callId === initialCall.callId && active.status === "calling") {
          sendVoiceSignal(active, "hangup");
          finishCall("No answer. Call ended.");
        }
      }, 35_000);
    } catch (error) {
      if (callRef.current.callId === initialCall.callId) {
        finishCall(error?.message || "Could not start the voice call.", "error");
      }
    }
  }

  async function acceptCall() {
    const incoming = callRef.current;
    if (incoming.status !== "incoming" || !incoming.offer) return;
    clearTimers();
    updateCall((current) => ({ ...current, status: "connecting", message: "Connecting microphone…" }));

    try {
      const stream = await requestMicrophone();
      if (callRef.current.callId !== incoming.callId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      localStreamRef.current = stream;
      const pc = createPeerConnection();
      await pc.setRemoteDescription(incoming.offer);
      await flushRemoteCandidates();
      stream.getAudioTracks().forEach((track) => pc.addTrack(track, stream));

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      const localDescription = pc.localDescription?.toJSON
        ? pc.localDescription.toJSON()
        : pc.localDescription;
      if (!sendVoiceSignal(callRef.current, "answer", localDescription)) {
        throw new Error("The workspace connection is offline. Reconnect before answering.");
      }
      flushLocalCandidates();
      updateCall((current) => ({ ...current, status: "connecting", message: "Connecting to " + current.peerName + "…" }));
    } catch (error) {
      const active = callRef.current;
      if (active.callId) sendVoiceSignal(active, "reject");
      finishCall(error?.message || "Could not answer the voice call.", "error");
    }
  }

  function rejectCall() {
    const incoming = callRef.current;
    if (incoming.callId) sendVoiceSignal(incoming, "reject");
    finishCall("Call declined.");
  }

  function hangUp() {
    const active = callRef.current;
    if (active.callId) {
      sendVoiceSignal(active, active.status === "incoming" ? "reject" : "hangup");
    }
    finishCall("Call ended.");
  }

  function toggleMute() {
    const muted = !callRef.current.muted;
    localStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !muted; });
    updateCall((current) => ({ ...current, muted }));
  }

  function enableRemoteAudio() {
    const audio = remoteAudioRef.current;
    if (!audio) return;
    audio.play()
      .then(() => setAudioPlaybackBlocked(false))
      .catch(() => setAudioPlaybackBlocked(true));
  }

  async function handleWorkspacePayload(payload) {
    if (payload?.type === "connection_state" && payload.connected === false) {
      if (ACTIVE_CALL_STATES.has(callRef.current.status)) {
        finishCall("Workspace connection lost. Reconnect to continue calling.", "error");
      }
      return;
    }
    if (payload?.type === "voice_signal_error") {
      updateCall((current) => ({ ...current, message: payload.error || "Voice signalling failed." }));
      return;
    }
    if (payload?.type !== "workspace_event" || payload.event?.event_type !== "voice_call_signal") return;

    const event = payload.event;
    const context = contextRef.current;
    if (!context.enabled || event.recipient_user_id !== context.currentUserId) return;
    if (event.actor_user_id !== context.peerUserId) return;

    let message;
    try { message = JSON.parse(event.description || ""); } catch { return; }
    if (message.conversation_id !== context.conversationId || !message.call_id || !message.kind) return;

    const active = callRef.current;
    if (message.kind === "offer") {
      if (ACTIVE_CALL_STATES.has(active.status)) {
        sendVoiceSignal({
          callId: message.call_id,
          conversationId: message.conversation_id,
          peerUserId: event.actor_user_id
        }, "busy");
        return;
      }
      clearTimers();
      releaseMedia();
      const incoming = {
        ...EMPTY_CALL,
        status: "incoming",
        callId: message.call_id,
        conversationId: message.conversation_id,
        peerUserId: event.actor_user_id,
        peerName: context.peerName,
        offer: message.signal,
        message: event.actor_user_id === context.peerUserId
          ? context.peerName + " is calling you"
          : "Incoming voice call"
      };
      updateCall(incoming);
      ringTimerRef.current = window.setTimeout(() => {
        const current = callRef.current;
        if (current.callId === incoming.callId && current.status === "incoming") {
          sendVoiceSignal(current, "reject");
          finishCall("Missed call.");
        }
      }, 45_000);
      return;
    }

    if (active.callId !== message.call_id ||
        active.conversationId !== message.conversation_id ||
        active.peerUserId !== event.actor_user_id) return;

    if (message.kind === "answer" && active.status === "calling") {
      const pc = peerConnectionRef.current;
      if (!pc) return;
      try {
        await pc.setRemoteDescription(message.signal);
        await flushRemoteCandidates();
        if (ringTimerRef.current) window.clearTimeout(ringTimerRef.current);
        ringTimerRef.current = null;
        updateCall((current) => ({ ...current, status: "connecting", message: "Connecting audio…" }));
      } catch {
        finishCall("Could not establish the audio connection.", "error");
      }
      return;
    }

    if (message.kind === "ice") {
      const pc = peerConnectionRef.current;
      if (!pc?.remoteDescription) {
        remoteCandidatesRef.current.push(message.signal);
      } else {
        try { await pc.addIceCandidate(message.signal); } catch { /* Ignore stale ICE candidates. */ }
      }
      return;
    }

    if (message.kind === "reject") {
      finishCall(active.status === "calling" ? "Call declined." : "Call declined.");
    } else if (message.kind === "busy") {
      finishCall(context.peerName + " is busy.");
    } else if (message.kind === "hangup") {
      finishCall("The other participant ended the call.");
    }
  }

  handlerRef.current = handleWorkspacePayload;

  useEffect(() => {
    if (!enabled || !conversationId || !peerUserId) return undefined;
    const unsubscribe = subscribeWorkspaceSocket((payload) => {
      void handlerRef.current?.(payload);
    });
    return () => {
      unsubscribe();
      const active = callRef.current;
      if (ACTIVE_CALL_STATES.has(active.status) && active.callId) {
        sendVoiceSignal(active, active.status === "incoming" ? "reject" : "hangup");
      }
      clearTimers();
      releaseMedia();
      callRef.current = EMPTY_CALL;
      setCall(EMPTY_CALL);
    };
  }, [enabled, conversationId, peerUserId, currentUserId]);

  useEffect(() => {
    const audio = remoteAudioRef.current;
    if (!audio) return;
    audio.srcObject = remoteStream;
    if (remoteStream) {
      audio.play().then(() => setAudioPlaybackBlocked(false)).catch(() => setAudioPlaybackBlocked(true));
    } else {
      audio.pause();
      setAudioPlaybackBlocked(false);
    }
  }, [remoteStream]);

  const isActive = ["calling", "connecting", "connected", "reconnecting"].includes(call.status);
  const showStart = !isActive && call.status !== "incoming";

  return (
    <section className="voice-call-card" aria-label="Direct-message voice chat">
      <div className="voice-call-heading">
        <span className="voice-call-icon"><Phone size={15} /></span>
        <div>
          <strong>Voice chat</strong>
          <small>Private audio call with {peerName}</small>
        </div>
      </div>

      {showStart && (
        <button className="voice-call-start" type="button" onClick={startCall}>
          <Phone size={14} /> {call.status === "ended" ? "Call again" : "Start voice call"}
        </button>
      )}

      {call.status === "incoming" && (
        <div className="voice-call-state" aria-live="polite">
          <div><strong>{call.peerName || peerName} is calling</strong><small>Accept to connect your microphone.</small></div>
          <div className="voice-call-actions">
            <button className="voice-call-answer" type="button" onClick={acceptCall}><Phone size={14} /> Answer</button>
            <button className="voice-call-hangup" type="button" onClick={rejectCall}><PhoneOff size={14} /> Decline</button>
          </div>
        </div>
      )}

      {isActive && (
        <div className="voice-call-state" aria-live="polite">
          <div><strong>{call.peerName || peerName}</strong><small>{call.message}</small></div>
          <div className="voice-call-actions">
            {(call.status === "connected" || call.status === "reconnecting") && (
              <button className="voice-call-secondary" type="button" onClick={toggleMute} aria-label={call.muted ? "Unmute microphone" : "Mute microphone"}>
                {call.muted ? <MicOff size={14} /> : <Mic size={14} />} {call.muted ? "Unmute" : "Mute"}
              </button>
            )}
            <button className="voice-call-hangup" type="button" onClick={hangUp}><PhoneOff size={14} /> End</button>
          </div>
        </div>
      )}

      {(call.status === "error" || call.status === "ended") && call.message && (
        <p className={"voice-call-notice" + (call.status === "error" ? " is-error" : "")} role="status">{call.message}</p>
      )}
      {audioPlaybackBlocked && (
        <button className="voice-call-secondary" type="button" onClick={enableRemoteAudio}>
          <Volume2 size={14} /> Enable speaker audio
        </button>
      )}
      <p className="voice-call-privacy">Peer-to-peer audio · No call recording or audio stored by CampusForge.</p>
      <audio ref={remoteAudioRef} autoPlay playsInline aria-label="Teammate voice audio" />
    </section>
  );
}
