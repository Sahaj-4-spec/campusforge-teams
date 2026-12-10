use serde::{Deserialize, Serialize};
use sqlx::{postgres::PgListener, PgPool};
use std::sync::Arc;
use tokio::sync::{broadcast, Mutex};
use uuid::Uuid;

/// An update emitted after a workspace change has been committed to PostgreSQL.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WorkspaceEvent {
    pub workspace_id: Uuid,
    pub board_id: Option<Uuid>,
    #[serde(default)]
    pub actor_user_id: Option<Uuid>,
    #[serde(default)]
    pub recipient_user_id: Option<Uuid>,
    #[serde(default)]
    pub task_id: Option<Uuid>,
    pub event_type: String,
    pub description: String,
    pub created_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Deserialize)]
struct WorkspaceEventEnvelope {
    origin_instance_id: Uuid,
    event: WorkspaceEvent,
}

/// Shared application state injected into Axum handlers.
#[derive(Clone)]
pub struct AppState {
    /// Pooled connection pool for ordinary application queries.
    pub db: PgPool,
    /// Direct/session-affine pool for PostgreSQL workspace event publication.
    pub workspace_event_db: PgPool,
    pub jwt_secret: String,
    pub storage: crate::storage::StorageService,
    pub workspace_events: broadcast::Sender<WorkspaceEvent>,
    pub instance_id: Uuid,
    /// Serializes periodic maintenance work on small preview database computes.
    pub(crate) maintenance_jobs: Arc<Mutex<()>>,
    /// Serializes cross-instance event relays without blocking maintenance jobs.
    pub(crate) workspace_event_publish: Arc<Mutex<()>>,
}

impl AppState {
    pub fn new(db: PgPool, jwt_secret: String, storage: crate::storage::StorageService) -> Self {
        // Local and test callers commonly use a direct PostgreSQL URL for both pools.
        // Production injects a separate session-affine pool for workspace notifications.
        Self::new_with_notification_db(db.clone(), db, jwt_secret, storage)
    }

    pub fn new_with_notification_db(
        db: PgPool,
        workspace_event_db: PgPool,
        jwt_secret: String,
        storage: crate::storage::StorageService,
    ) -> Self {
        let (workspace_events, _) = broadcast::channel(256);
        Self {
            db,
            workspace_event_db,
            jwt_secret,
            storage,
            workspace_events,
            instance_id: Uuid::new_v4(),
            maintenance_jobs: Arc::new(Mutex::new(())),
            workspace_event_publish: Arc::new(Mutex::new(())),
        }
    }

    /// Atomically enforce a fixed-window limit shared by every application instance.
    pub async fn check_rate_limit(&self, key: &str, limit: i32, window_seconds: i32) -> Result<bool, sqlx::Error> {
        sqlx::query_scalar::<_, bool>(
            "INSERT INTO api_rate_limits (bucket_key, window_started_at, request_count)
             VALUES ($1, NOW(), 1)
             ON CONFLICT (bucket_key) DO UPDATE SET
               window_started_at = CASE
                 WHEN api_rate_limits.window_started_at + make_interval(secs => $3) <= NOW() THEN NOW()
                 ELSE api_rate_limits.window_started_at END,
               request_count = CASE
                 WHEN api_rate_limits.window_started_at + make_interval(secs => $3) <= NOW() THEN 1
                 ELSE api_rate_limits.request_count + 1 END
             RETURNING request_count <= $2"
        )
        .bind(key)
        .bind(limit)
        .bind(window_seconds)
        .fetch_one(&self.db)
        .await
    }

    pub fn publish_workspace_event(
        &self,
        workspace_id: Uuid,
        board_id: Option<Uuid>,
        event_type: impl Into<String>,
        description: impl Into<String>,
    ) {
        self.publish_event(workspace_id,board_id,None,None,None,event_type,description);
    }

    pub fn publish_user_workspace_event(
        &self,
        workspace_id: Uuid,
        board_id: Option<Uuid>,
        actor_user_id: Option<Uuid>,
        event_type: impl Into<String>,
        description: impl Into<String>,
    ) {
        self.publish_event(workspace_id,board_id,actor_user_id,None,None,event_type,description);
    }

    /// Publish an event that is delivered only to one workspace member.
    /// Used for private direct-message notifications so other workspace
    /// members cannot infer private conversation activity.
    pub fn publish_private_workspace_event(
        &self,
        workspace_id: Uuid,
        recipient_user_id: Uuid,
        actor_user_id: Option<Uuid>,
        event_type: impl Into<String>,
        description: impl Into<String>,
    ) {
        self.publish_event(workspace_id,None,actor_user_id,Some(recipient_user_id),None,event_type,description);
    }

    /// Publish an ephemeral task-level event, such as a teammate editing a card.
    pub fn publish_task_workspace_event(
        &self,
        workspace_id: Uuid,
        board_id: Uuid,
        task_id: Uuid,
        actor_user_id: Option<Uuid>,
        event_type: impl Into<String>,
        description: impl Into<String>,
    ) {
        self.publish_event(workspace_id,Some(board_id),actor_user_id,None,Some(task_id),event_type,description);
    }

    fn publish_event(
        &self,
        workspace_id: Uuid,
        board_id: Option<Uuid>,
        actor_user_id: Option<Uuid>,
        recipient_user_id: Option<Uuid>,
        task_id: Option<Uuid>,
        event_type: impl Into<String>,
        description: impl Into<String>,
    ) {
        let event = WorkspaceEvent {
            workspace_id,
            board_id,
            actor_user_id,
            recipient_user_id,
            task_id,
            event_type: event_type.into(),
            description: description.into(),
            created_at: chrono::Utc::now(),
        };
        let _ = self.workspace_events.send(event.clone());

        let event_db = self.workspace_event_db.clone();
        let workspace_event_publish = self.workspace_event_publish.clone();
        let envelope = WorkspaceEventEnvelopeOwned {
            origin_instance_id: self.instance_id,
            event,
        };
        let Ok(payload) = serde_json::to_string(&envelope) else { return; };
        tokio::spawn(async move {
            // Serialize only relay writes; housekeeping must not delay collaboration events.
            let _publish_guard = workspace_event_publish.lock().await;
            if let Err(error) = sqlx::query("SELECT pg_notify('campusforge_workspace_events',$1)")
                .bind(payload)
                .fetch_one(&event_db)
                .await
            {
                tracing::warn!(%error, "Could not publish workspace event through PostgreSQL");
            }
        });
    }
}

#[derive(Serialize)]
struct WorkspaceEventEnvelopeOwned {
    origin_instance_id: Uuid,
    event: WorkspaceEvent,
}

/// Relay cross-instance workspace notifications into the local WebSocket
/// broadcast channel. PostgreSQL NOTIFY is a signal only; persistent data
/// remains in PostgreSQL and clients reload through the authorized REST API.
pub async fn run_postgres_workspace_listener(state: AppState, listener_database_url: String) {
    let mut listener = loop {
        match PgListener::connect(&listener_database_url).await {
            Ok(mut listener) => {
                match listener.listen("campusforge_workspace_events").await {
                    Ok(()) => break listener,
                    Err(error) => {
                        tracing::error!(%error, "Could not subscribe to workspace events");
                    }
                }
            }
            Err(error) => tracing::error!(%error, "Could not connect workspace event listener"),
        }
        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    };

    loop {
        match listener.recv().await {
            Ok(message) => {
                let envelope = match serde_json::from_str::<WorkspaceEventEnvelope>(message.payload()) {
                    Ok(envelope) => envelope,
                    Err(error) => {
                        tracing::warn!(%error, "Ignoring malformed workspace event notification");
                        continue;
                    }
                };
                if envelope.origin_instance_id != state.instance_id {
                    let _ = state.workspace_events.send(envelope.event);
                }
            }
            Err(error) => {
                tracing::warn!(%error, "Workspace event listener disconnected; reconnecting");
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                loop {
                    match PgListener::connect(&listener_database_url).await {
                        Ok(mut next) => match next.listen("campusforge_workspace_events").await {
                            Ok(()) => { listener = next; break; }
                            Err(error) => tracing::error!(%error, "Could not restore workspace event subscription"),
                        },
                        Err(error) => tracing::error!(%error, "Could not reconnect workspace event listener"),
                    }
                    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                }
            }
        }
    }
}

/// Remove expired rate-limit keys periodically so the shared table remains bounded.
pub async fn run_rate_limit_cleanup(state: AppState) {
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(900)).await;
        let _maintenance_guard = state.maintenance_jobs.lock().await;
        if let Err(error) = sqlx::query("DELETE FROM api_rate_limits WHERE window_started_at < NOW() - INTERVAL '1 day'")
            .execute(&state.db).await {
            tracing::warn!(%error, "Could not clean expired authentication rate-limit keys");
        }
    }
}
#[cfg(test)]
mod postgres_listener_tests {
    use sqlx::postgres::PgListener;
    use std::time::Duration;
    use uuid::Uuid;

    #[tokio::test]
    async fn session_affine_listener_receives_notify_from_direct_publisher_pool() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("Skipping PostgreSQL listener test: DATABASE_URL is not configured");
            return;
        };

        let listener_url = crate::db::session_affine_database_url(&database_url)
            .expect("the test database URL should be valid");
        let mut listener = PgListener::connect(&listener_url)
            .await
            .expect("the session-affine listener connection should open");
        let channel = format!("cf_evt_{}", Uuid::new_v4().simple());
        let payload = Uuid::new_v4().to_string();

        listener.listen(&channel).await.expect("the listener should subscribe");

        let pool = crate::db::connect_session_affine(&listener_url)
            .await
            .expect("the direct notification publisher pool should open");
        sqlx::query("SELECT pg_notify($1, $2)")
            .bind(&channel)
            .bind(&payload)
            .fetch_one(&pool)
            .await
            .expect("the application pool should publish the event");

        let notification = tokio::time::timeout(Duration::from_secs(5), listener.recv())
            .await
            .expect("the PostgreSQL notification should arrive promptly")
            .expect("the listener should remain connected");
        assert_eq!(notification.channel(), channel);
        assert_eq!(notification.payload(), payload);

        pool.close().await;
    }
}


#[cfg(test)]
mod postgres_listener_relay_tests {
    use super::{run_postgres_workspace_listener, AppState};
    use std::time::{Duration, Instant};
    use uuid::Uuid;

    /// Exercises the full cross-instance path:
    /// application publisher -> PostgreSQL NOTIFY -> receiving instance listener
    /// -> receiving instance broadcast bus (the bus consumed by authenticated WebSockets).
    #[tokio::test]
    async fn application_publisher_reaches_second_instance_event_bus() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("Skipping PostgreSQL relay test: DATABASE_URL is not configured");
            return;
        };

        let listener_database_url = crate::db::session_affine_database_url(&database_url)
            .expect("the listener database URL should be valid");
        let application_pool = crate::db::connect(&database_url)
            .await
            .expect("the application query pool should open");
        let publisher_pool = crate::db::connect_session_affine(&listener_database_url)
            .await
            .expect("the direct event publisher pool should open");
        let publishing_storage = crate::storage::StorageService::from_env()
            .await
            .expect("publisher test storage should initialize");
        let receiving_storage = crate::storage::StorageService::from_env()
            .await
            .expect("receiver test storage should initialize");

        let publishing_state = AppState::new_with_notification_db(
            application_pool.clone(),
            publisher_pool.clone(),
            "notification-relay-test-secret".to_string(),
            publishing_storage,
        );
        let receiving_pool = crate::db::connect(&database_url)
            .await
            .expect("the receiving instance query pool should open");
        let receiving_state = AppState::new(
            receiving_pool.clone(),
            "notification-relay-test-secret".to_string(),
            receiving_storage,
        );
        let mut received_events = receiving_state.workspace_events.subscribe();

        let listener_state = receiving_state.clone();
        let listener_task = tokio::spawn(async move {
            run_postgres_workspace_listener(listener_state, listener_database_url).await;
        });

        // Wait for the receiving instance to be subscribed before publishing.
        // This avoids timing-only sleeps and reduces flakiness on hosted CI runners.
        let ready_deadline = Instant::now() + Duration::from_secs(8);
        loop {
            let subscribed: bool = sqlx::query_scalar(
                "SELECT EXISTS(
                    SELECT 1
                      FROM pg_stat_activity
                     WHERE datname = current_database()
                       AND pid <> pg_backend_pid()
                       AND query LIKE 'LISTEN %campusforge_workspace_events%'
                )",
            )
            .fetch_one(&publisher_pool)
            .await
            .expect("the listener subscription should be inspectable");

            if subscribed {
                break;
            }
            assert!(
                Instant::now() < ready_deadline,
                "the receiving instance did not subscribe to workspace events before the deadline"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }

        let workspace_id = Uuid::new_v4();
        publishing_state.publish_workspace_event(
            workspace_id,
            None,
            "notification_relay_test",
            "Ephemeral application-to-application relay integration test",
        );

        let received = tokio::time::timeout(Duration::from_secs(8), received_events.recv())
            .await
            .expect("the second instance should receive the relayed workspace event promptly")
            .expect("the receiving instance broadcast channel should remain open");

        assert_eq!(received.workspace_id, workspace_id);
        assert_eq!(received.event_type, "notification_relay_test");
        assert_eq!(
            received.description,
            "Ephemeral application-to-application relay integration test"
        );
        assert_eq!(received.actor_user_id, None);
        assert_eq!(received.recipient_user_id, None);

        listener_task.abort();
        let _ = listener_task.await;
        application_pool.close().await;
        publisher_pool.close().await;
        receiving_pool.close().await;
    }
}
