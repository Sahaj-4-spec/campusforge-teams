# CampusForge Teams — Direct-message voice chat

## Scope

The first voice-chat release adds live one-to-one audio calls inside an existing direct-message conversation. Team-channel/group calls and voice-message recording are not included in this release.

## Call flow

1. Both people sign in and open the same direct-message conversation.
2. The caller selects **Start voice call** and grants microphone access.
3. CampusForge relays a bounded WebRTC offer/answer/ICE signal over the existing authenticated workspace WebSocket.
4. The server checks that the sender and recipient are the two active workspace members in the exact direct conversation before relaying the signal.
5. The browser establishes an audio-only WebRTC peer connection. Users can mute their microphone or end the call.

The server derives the sender identity from the authenticated WebSocket session; it does not accept a caller-supplied sender ID.

## Privacy and storage

- Microphone audio is sent peer-to-peer by the browsers; CampusForge does not upload, record, transcribe, or store call audio.
- The SDP/ICE call-signalling envelope is relayed only to the other participant. It is not inserted into chat messages or application tables. Cross-instance delivery uses PostgreSQL NOTIFY as a transient relay.
- Calls are not used by the AI assistant and do not consume an AI provider API key or model credits.
- The browser asks for microphone access only after the user starts or accepts a call. The user can revoke permission through browser settings.
- WebRTC media transport is encrypted by the browser's WebRTC implementation. A direct peer connection can expose network connection metadata such as ICE candidates to the other call participant.

## Network requirement

The initial implementation uses public STUN servers and a direct peer connection. This works on many home and office networks, but restrictive firewalls or symmetric NAT can prevent a connection. A TURN relay is not configured or paid for in this release. A managed TURN service can be added later through server-side credentials if more reliable connectivity is required; never place TURN credentials in frontend build variables.

## Manual acceptance

Use two separate test accounts that belong to the same workspace:

- Open the same direct-message conversation in two browsers or browser profiles.
- Start a call from one side. Confirm the other side sees an incoming-call prompt.
- Accept on the second side. Verify two-way audio and the connected state.
- Mute and unmute the microphone; confirm the remote side no longer hears the muted participant.
- End the call from either side. Confirm the other side returns to an ended state.
- Decline an incoming call and verify the caller sees the decline.
- Test microphone denial, an unavailable WebSocket, and a network that blocks direct peer connections. The UI should show a recoverable error rather than hanging indefinitely.
- Change conversations or leave the Chat section during a call. The call must be ended and microphone tracks stopped.

## Automated checks

The backend unit tests validate accepted signalling kinds, required media payloads, payload-size bounds, and payload-free call-control events. CI also builds the frontend and compiles/tests the Rust backend.
