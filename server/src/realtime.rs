use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use serde::Deserialize;
use serde_json::json;
use std::time::Duration;
use tokio::time::{interval, timeout, Instant};
use uuid::Uuid;

use crate::{
    auth::{frontend_origin_matches, session_token_from_headers, verify_session_token},
    state::AppState,
};

#[derive(Debug, Deserialize)]
struct AuthenticateMessage {
    #[serde(rename = "type")]
    message_type: String,
    workspace_id: Uuid,
}

#[derive(Debug, Deserialize)]
struct ClientWorkspaceMessage {
    #[serde(rename = "type")]
    message_type: String,
    #[serde(default)]
    board_id: Option<Uuid>,
    #[serde(default)]
    task_id: Option<Uuid>,
    #[serde(default)]
    editing: Option<bool>,
    #[serde(default)]
    conversation_id: Option<Uuid>,
    #[serde(default)]
    recipient_user_id: Option<Uuid>,
    #[serde(default)]
    call_id: Option<Uuid>,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    signal: Option<serde_json::Value>,
}

const MAX_VOICE_SIGNAL_JSON_BYTES: usize = 5_000;
const MAX_VOICE_SIGNAL_DESCRIPTION_BYTES: usize = 6_000;

fn voice_signal_description(
    conversation_id: Uuid,
    call_id: Uuid,
    kind: &str,
    signal: Option<serde_json::Value>,
) -> Result<String, &'static str> {
    if !matches!(kind, "offer" | "answer" | "ice" | "reject" | "hangup" | "busy") {
        return Err("Unsupported voice signalling event");
    }

    let signal = signal.unwrap_or(serde_json::Value::Null);
    if matches!(kind, "offer" | "answer" | "ice") && signal.is_null() {
        return Err("Voice signalling data is required");
    }
    if matches!(kind, "reject" | "hangup" | "busy") && !signal.is_null() {
        return Err("This voice signalling event cannot contain media data");
    }

    let signal_json = serde_json::to_vec(&signal).map_err(|_| "Voice signalling data is invalid")?;
    if signal_json.len() > MAX_VOICE_SIGNAL_JSON_BYTES {
        return Err("Voice signalling data is too large");
    }

    let description = serde_json::json!({
        "conversation_id": conversation_id,
        "call_id": call_id,
        "kind": kind,
        "signal": signal
    }).to_string();
    if description.len() > MAX_VOICE_SIGNAL_DESCRIPTION_BYTES {
        return Err("Voice signalling data is too large");
    }
    Ok(description)
}

async fn websocket_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    websocket: WebSocketUpgrade,
) -> Response {
    if !frontend_origin_matches(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(token) = session_token_from_headers(&headers) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let (user_id, expires_at, session_id) =
        match verify_session_token(&token, &state.jwt_secret) {
            Ok(identity) => identity,
            Err(_) => return StatusCode::UNAUTHORIZED.into_response(),
        };
    let session_active: Result<bool, sqlx::Error> = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM auth_sessions
             WHERE id=$1 AND user_id=$2
               AND revoked_at IS NULL AND expires_at > NOW()
        )",
    )
    .bind(session_id)
    .bind(user_id)
    .fetch_one(&state.db)
    .await;
    match session_active {
        Ok(true) => {}
        Ok(false) => return StatusCode::UNAUTHORIZED.into_response(),
        Err(error) => {
            tracing::error!(%error, "Could not validate WebSocket authentication session");
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        }
    }
    websocket
        .on_upgrade(move |socket| handle_socket(socket, state, user_id, expires_at, session_id))
        .into_response()
}

async fn send_error(socket: &mut WebSocket, message: &'static str) {
    let payload = json!({ "type": "error", "error": message }).to_string();
    let _ = socket.send(Message::Text(payload.into())).await;
    let _ = socket.send(Message::Close(None)).await;
}

async fn send_voice_signal_error(socket: &mut WebSocket, message: &'static str) {
    let payload = json!({ "type": "voice_signal_error", "error": message }).to_string();
    let _ = socket.send(Message::Text(payload.into())).await;
}

async fn handle_socket(
    mut socket: WebSocket,
    state: AppState,
    user_id: Uuid,
    expires_at: usize,
    session_id: Uuid,
) {
    let first_message = timeout(Duration::from_secs(10), socket.recv()).await;
    let message = match first_message {
        Ok(Some(Ok(Message::Text(text)))) => text,
        _ => {
            send_error(&mut socket, "Authenticate within 10 seconds to join the workspace").await;
            return;
        }
    };

    let authentication: AuthenticateMessage = match serde_json::from_str::<AuthenticateMessage>(&message) {
        Ok(value) if value.message_type == "authenticate" => value,
        _ => {
            send_error(&mut socket, "Invalid WebSocket authentication message").await;
            return;
        }
    };

    let is_member = match sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM workspace_members WHERE user_id=$1 AND workspace_id=$2)",
    )
    .bind(user_id)
    .bind(authentication.workspace_id)
    .fetch_one(&state.db)
    .await {
        Ok(value) => value,
        Err(error) => {
            tracing::error!(%error, "Could not verify WebSocket workspace membership");
            send_error(&mut socket, "Unable to join the workspace right now").await;
            return;
        }
    };
    if !is_member {
        send_error(&mut socket, "You are not a member of the selected workspace").await;
        return;
    }
    // The socket may wait up to ten seconds for its join message. Re-check
    // revocation immediately before joining to close the logout-during-upgrade race.
    let session_active: Result<bool, sqlx::Error> = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM auth_sessions
             WHERE id=$1 AND user_id=$2
               AND revoked_at IS NULL AND expires_at > NOW()
        )",
    )
    .bind(session_id)
    .bind(user_id)
    .fetch_one(&state.db)
    .await;
    match session_active {
        Ok(true) => {}
        Ok(false) => {
            send_error(&mut socket, "Authentication session expired or revoked").await;
            return;
        }
        Err(error) => {
            tracing::error!(%error, "Could not revalidate WebSocket session before joining");
            send_error(&mut socket, "Unable to verify the authentication session").await;
            return;
        }
    }

    let workspace_id = authentication.workspace_id;
    let connection_id = Uuid::new_v4();
    if let Err(error) = sqlx::query(
        "INSERT INTO workspace_presence(connection_id,workspace_id,user_id) VALUES($1,$2,$3)",
    )
    .bind(connection_id)
    .bind(workspace_id)
    .bind(user_id)
    .execute(&state.db)
    .await {
        tracing::error!(%error, "Could not register workspace presence");
        send_error(&mut socket, "Unable to establish workspace presence right now").await;
        return;
    }

    let mut events = state.workspace_events.subscribe();
    let now = chrono::Utc::now().timestamp().max(0) as usize;
    let remaining_seconds = expires_at.saturating_sub(now) as u64;
    let session_expiry = tokio::time::sleep(Duration::from_secs(remaining_seconds));
    tokio::pin!(session_expiry);
    let mut heartbeat = interval(Duration::from_secs(30));
    heartbeat.tick().await;
    let mut last_typing = None::<Instant>;
    let mut voice_signal_window = Instant::now();
    let mut voice_signal_count = 0_u32;

    state.publish_user_workspace_event(
        workspace_id,
        None,
        Some(user_id),
        "presence_joined",
        "A workspace member came online",
    );
    let ready = json!({ "type": "ready" }).to_string();
    if socket.send(Message::Text(ready.into())).await.is_err() {
        let _ = sqlx::query("DELETE FROM workspace_presence WHERE connection_id=$1")
            .bind(connection_id).execute(&state.db).await;
        state.publish_user_workspace_event(workspace_id,None,Some(user_id),"presence_left","A workspace member went offline");
        return;
    }

    loop {
        tokio::select! {
            _ = &mut session_expiry => {
                send_error(&mut socket, "Your session has expired; sign in again").await;
                break;
            }
            _ = heartbeat.tick() => {
                let session_active: Result<bool, sqlx::Error> = sqlx::query_scalar(
                    "SELECT EXISTS(
                        SELECT 1 FROM auth_sessions
                         WHERE id=$1 AND user_id=$2
                           AND revoked_at IS NULL AND expires_at > NOW()
                    )",
                )
                .bind(session_id)
                .bind(user_id)
                .fetch_one(&state.db)
                .await;
                match session_active {
                    Ok(true) => {}
                    Ok(false) => {
                        send_error(&mut socket, "Your session was signed out; sign in again").await;
                        break;
                    }
                    Err(error) => {
                        tracing::error!(%error, "Could not validate WebSocket session");
                        send_error(&mut socket, "Your session could not be verified; reconnect after signing in").await;
                        break;
                    }
                }
                if let Err(error) = sqlx::query("UPDATE workspace_presence SET last_seen_at=NOW() WHERE connection_id=$1")
                    .bind(connection_id).execute(&state.db).await
                {
                    tracing::warn!(%error, "Could not refresh workspace presence lease");
                }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Ping(payload))) => {
                        if socket.send(Message::Pong(payload)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Text(text))) if text.len() <= 8_000 => {
                        if let Ok(client_event) = serde_json::from_str::<ClientWorkspaceMessage>(&text) {
                            if client_event.message_type == "board_view" {
                                let valid_board = if let Some(board_id) = client_event.board_id {
                                    sqlx::query_scalar::<_,bool>(
                                        "SELECT EXISTS(SELECT 1 FROM boards WHERE id=$1 AND workspace_id=$2)",
                                    ).bind(board_id).bind(workspace_id).fetch_one(&state.db).await.unwrap_or(false)
                                } else {
                                    true
                                };
                                if valid_board {
                                    let previous_board: Option<Uuid> = sqlx::query_scalar(
                                        "SELECT board_id FROM workspace_presence WHERE connection_id=$1",
                                    ).bind(connection_id).fetch_optional(&state.db).await.ok().flatten();
                                    if previous_board != client_event.board_id {
                                        if let Err(error) = sqlx::query(
                                            "UPDATE workspace_presence SET board_id=$1,last_seen_at=NOW() WHERE connection_id=$2",
                                        ).bind(client_event.board_id).bind(connection_id).execute(&state.db).await {
                                            tracing::warn!(%error, "Could not update active board presence");
                                        } else {
                                            if let Some(previous_board) = previous_board {
                                                state.publish_user_workspace_event(
                                                    workspace_id, Some(previous_board), Some(user_id),
                                                    "presence_left", "A teammate left this board",
                                                );
                                            }
                                            if let Some(board_id) = client_event.board_id {
                                                state.publish_user_workspace_event(
                                                    workspace_id, Some(board_id), Some(user_id),
                                                    "presence_joined", "A teammate is viewing this board",
                                                );
                                            }
                                        }
                                    }
                                }
                            } else if client_event.message_type == "card_editing" {
                                if let (Some(board_id), Some(task_id), Some(editing)) =
                                    (client_event.board_id, client_event.task_id, client_event.editing)
                                {
                                    let is_viewing_board: bool = sqlx::query_scalar(
                                        "SELECT EXISTS(SELECT 1 FROM workspace_presence
                                         WHERE connection_id=$1 AND workspace_id=$2 AND board_id=$3)",
                                    ).bind(connection_id).bind(workspace_id).bind(board_id)
                                        .fetch_one(&state.db).await.unwrap_or(false);
                                    let task_on_board: bool = sqlx::query_scalar(
                                        "SELECT EXISTS(SELECT 1 FROM tasks t
                                         JOIN lists l ON l.id=t.list_id
                                         WHERE t.id=$1 AND l.board_id=$2)",
                                    ).bind(task_id).bind(board_id).fetch_one(&state.db).await.unwrap_or(false);
                                    if is_viewing_board && task_on_board {
                                        state.publish_task_workspace_event(
                                            workspace_id,
                                            board_id,
                                            task_id,
                                            Some(user_id),
                                            if editing { "card_editing_started" } else { "card_editing_stopped" },
                                            if editing { "A teammate is editing this card" } else { "A teammate stopped editing this card" },
                                        );
                                    }
                                }
                            } else if client_event.message_type == "typing" {
                                let now = Instant::now();
                                let should_publish = last_typing
                                    .map(|last| now.duration_since(last) >= Duration::from_millis(1500))
                                    .unwrap_or(true);
                                if should_publish {
                                    let valid_board = if let Some(board_id) = client_event.board_id {
                                        sqlx::query_scalar::<_,bool>(
                                            "SELECT EXISTS(SELECT 1 FROM boards WHERE id=$1 AND workspace_id=$2)",
                                        ).bind(board_id).bind(workspace_id).fetch_one(&state.db).await.unwrap_or(false)
                                    } else {
                                        true
                                    };
                                    if valid_board {
                                        state.publish_user_workspace_event(
                                            workspace_id,
                                            client_event.board_id,
                                            Some(user_id),
                                            "typing_indicator",
                                            "A workspace member is typing",
                                        );
                                        last_typing = Some(now);
                                    }
                                }
                            } else if client_event.message_type == "voice_signal" {
                                if voice_signal_window.elapsed() >= Duration::from_secs(60) {
                                    voice_signal_window = Instant::now();
                                    voice_signal_count = 0;
                                }
                                if voice_signal_count >= 180 {
                                    send_voice_signal_error(&mut socket, "Too many voice signalling events; slow down").await;
                                    continue;
                                }
                                voice_signal_count += 1;

                                let (Some(conversation_id), Some(recipient_user_id), Some(call_id), Some(kind)) = (
                                    client_event.conversation_id,
                                    client_event.recipient_user_id,
                                    client_event.call_id,
                                    client_event.kind.as_deref(),
                                ) else {
                                    send_voice_signal_error(&mut socket, "Voice signalling details are incomplete").await;
                                    continue;
                                };

                                let description = match voice_signal_description(
                                    conversation_id,
                                    call_id,
                                    kind,
                                    client_event.signal,
                                ) {
                                    Ok(value) => value,
                                    Err(message) => {
                                        send_voice_signal_error(&mut socket, message).await;
                                        continue;
                                    }
                                };

                                // Signalling is limited to the two authenticated participants
                                // in this exact workspace conversation. Never relay a caller-
                                // supplied sender identity or broadcast SDP to the whole team.
                                let permitted: Result<bool, sqlx::Error> = sqlx::query_scalar(
                                    "SELECT EXISTS(
                                        SELECT 1
                                          FROM chat_conversations c
                                          JOIN workspace_members sender
                                            ON sender.workspace_id=c.workspace_id AND sender.user_id=$3
                                          JOIN workspace_members recipient
                                            ON recipient.workspace_id=c.workspace_id AND recipient.user_id=$4
                                         WHERE c.id=$1 AND c.workspace_id=$2
                                           AND (
                                                (c.participant_low=$3 AND c.participant_high=$4)
                                                OR (c.participant_low=$4 AND c.participant_high=$3)
                                           )
                                    )",
                                )
                                .bind(conversation_id)
                                .bind(workspace_id)
                                .bind(user_id)
                                .bind(recipient_user_id)
                                .fetch_one(&state.db)
                                .await;

                                match permitted {
                                    Ok(true) => state.publish_private_workspace_event(
                                        workspace_id,
                                        recipient_user_id,
                                        Some(user_id),
                                        "voice_call_signal",
                                        description,
                                    ),
                                    Ok(false) => {
                                        send_voice_signal_error(&mut socket, "You cannot signal this direct conversation").await;
                                    }
                                    Err(error) => {
                                        tracing::warn!(%error, "Could not validate direct voice call participants");
                                        send_voice_signal_error(&mut socket, "Could not validate this voice call").await;
                                    }
                                }
                            }
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Err(error)) => {
                        tracing::debug!(%error, "WebSocket receive ended");
                        break;
                    }
                    _ => {}
                }
            }
            event = events.recv() => {
                match event {
                    Ok(event) if event.workspace_id == workspace_id
                        && event.recipient_user_id.map_or(true, |recipient| recipient == user_id) => {
                        let payload = match serde_json::to_string(&json!({
                            "type": "workspace_event",
                            "event": event
                        })) {
                            Ok(payload) => payload,
                            Err(error) => {
                                tracing::error!(%error, "Could not serialize workspace event");
                                continue;
                            }
                        };
                        if socket.send(Message::Text(payload.into())).await.is_err() {
                            break;
                        }
                    }
                    Ok(_) => {}
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                        let payload = json!({ "type": "refresh_required" }).to_string();
                        if socket.send(Message::Text(payload.into())).await.is_err() {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    }

    let active_board: Option<Uuid> = sqlx::query_scalar(
        "SELECT board_id FROM workspace_presence WHERE connection_id=$1",
    ).bind(connection_id).fetch_optional(&state.db).await.ok().flatten();
    if let Err(error) = sqlx::query("DELETE FROM workspace_presence WHERE connection_id=$1")
        .bind(connection_id)
        .execute(&state.db)
        .await
    {
        tracing::warn!(%error, "Could not remove workspace presence lease");
    }
    if let Some(board_id) = active_board {
        state.publish_user_workspace_event(
            workspace_id, Some(board_id), Some(user_id),
            "presence_left", "A teammate left this board",
        );
    }
    state.publish_user_workspace_event(
        workspace_id,
        None,
        Some(user_id),
        "presence_left",
        "A workspace member went offline",
    );
}

pub fn router() -> Router<AppState> {
    Router::new().route("/", get(websocket_handler))
}


#[cfg(test)]
mod voice_signal_tests {
    use super::voice_signal_description;
    use serde_json::json;
    use uuid::Uuid;

    #[test]
    fn accepts_bounded_offer_answer_and_ice_payloads() {
        let conversation_id = Uuid::new_v4();
        let call_id = Uuid::new_v4();
        for (kind, signal) in [
            ("offer", json!({ "type": "offer", "sdp": "v=0\\r\\n..." })),
            ("answer", json!({ "type": "answer", "sdp": "v=0\\r\\n..." })),
            ("ice", json!({ "candidate": "candidate:1 1 UDP 1 192.0.2.1 1234 typ host" })),
        ] {
            let description = voice_signal_description(
                conversation_id, call_id, kind, Some(signal)
            ).expect("valid bounded signal");
            let decoded: serde_json::Value =
                serde_json::from_str(&description).expect("valid JSON description");
            assert_eq!(decoded["conversation_id"], conversation_id.to_string());
            assert_eq!(decoded["call_id"], call_id.to_string());
            assert_eq!(decoded["kind"], kind);
        }
    }

    #[test]
    fn permits_payload_free_call_controls() {
        let description = voice_signal_description(
            Uuid::new_v4(), Uuid::new_v4(), "hangup", None
        ).expect("hangup has no media payload");
        let decoded: serde_json::Value =
            serde_json::from_str(&description).expect("valid JSON description");
        assert_eq!(decoded["kind"], "hangup");
        assert!(decoded["signal"].is_null());
    }

    #[test]
    fn rejects_unknown_events_missing_payloads_and_oversized_sdp() {
        let conversation_id = Uuid::new_v4();
        let call_id = Uuid::new_v4();
        assert!(voice_signal_description(conversation_id, call_id, "typing", None).is_err());
        assert!(voice_signal_description(conversation_id, call_id, "offer", None).is_err());
        assert!(voice_signal_description(
            conversation_id, call_id, "hangup", Some(json!({ "sdp": "not allowed" }))
        ).is_err());
        assert!(voice_signal_description(
            conversation_id, call_id, "offer", Some(json!({ "sdp": "x".repeat(6_000) }))
        ).is_err());
    }
}
