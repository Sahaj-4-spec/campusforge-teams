use reqwest::Client;
use serde::Serialize;
use sqlx::FromRow;
use std::{env, time::Duration as StdDuration};
use tokio::time::interval;
use uuid::Uuid;

use crate::state::AppState;

pub fn email_delivery_available() -> bool {
    env::var("RESEND_API_KEY").is_ok_and(|value| !value.trim().is_empty())
        && env::var("EMAIL_FROM").is_ok_and(|value| !value.trim().is_empty())
}

#[derive(Debug, Serialize)]
struct SecurityEmail<'a> {
    from: &'a str,
    to: [&'a str; 1],
    subject: &'a str,
    text: &'a str,
}

/// Deliver one-off account-security email through the same server-side Resend
/// configuration as notifications. Callers must never log the message body:
/// password-reset URLs contain a short-lived bearer token.
/// Send a transactional email through the server-side Resend integration.
/// Keep bearer tokens out of logs and provide an application-generated idempotency key.
pub async fn send_transactional_email(
    recipient: &str,
    subject: &str,
    text: &str,
    idempotency_key: &str,
) -> Result<(), String> {
    let api_key = env::var("RESEND_API_KEY")
        .map_err(|_| "Email delivery is not configured".to_owned())?;
    let sender = env::var("EMAIL_FROM")
        .map_err(|_| "Email delivery is not configured".to_owned())?;
    if api_key.trim().is_empty() || sender.trim().is_empty() {
        return Err("Email delivery is not configured".to_owned());
    }

    let payload = SecurityEmail {
        from: &sender,
        to: [recipient],
        subject,
        text,
    };
    let client = Client::builder()
        .timeout(StdDuration::from_secs(10))
        .build()
        .map_err(|_| "Could not initialize email delivery".to_owned())?;
    let response = client
        .post("https://api.resend.com/emails")
        .bearer_auth(api_key)
        .header("Idempotency-Key", idempotency_key)
        .json(&payload)
        .send()
        .await
        .map_err(|_| "Email provider request failed".to_owned())?;
    if !response.status().is_success() {
        return Err(format!("Email provider returned HTTP {}", response.status()));
    }
    Ok(())
}

pub async fn send_security_email(
    recipient: &str,
    subject: &str,
    text: &str,
    idempotency_key: &str,
) -> Result<(), String> {
    send_transactional_email(recipient, subject, text, idempotency_key).await
}

#[derive(Debug, FromRow)]
struct EmailJob {
    id: Uuid,
    notification_id: Uuid,
    recipient_user_id: Uuid,
    attempts: i32,
}

#[derive(Debug, FromRow)]
struct EmailContent {
    recipient_email: String,
    title: String,
    body: String,
    email_enabled: bool,
}

#[derive(Debug, Serialize)]
struct ResendEmail<'a> {
    from: &'a str,
    to: [&'a str; 1],
    subject: &'a str,
    text: &'a str,
}

async fn claim_email_jobs(state: &AppState) -> Vec<EmailJob> {
    let mut transaction = match state.db.begin().await {
        Ok(transaction) => transaction,
        Err(error) => {
            tracing::error!(%error, "Could not begin notification email batch");
            return Vec::new();
        }
    };

    let stale_ambiguous = sqlx::query(
        "UPDATE notification_email_outbox SET status='reconciliation', locked_at=NULL,
                last_error='Provider idempotency window expired; reconcile delivery before retrying', updated_at=NOW()
          WHERE status IN ('queued','processing')
            AND first_provider_attempt_at < NOW() - INTERVAL '24 hours'
            AND (status='queued' OR locked_at < NOW() - INTERVAL '5 minutes')"
    ).execute(&mut *transaction).await;
    if let Err(error) = stale_ambiguous { tracing::error!(%error, "Could not quarantine ambiguous notification jobs"); return Vec::new(); }

    let exhausted = sqlx::query(
        "UPDATE notification_email_outbox SET status='failed', locked_at=NULL, last_error='Delivery attempt limit exhausted', updated_at=NOW()
          WHERE status='processing' AND locked_at < NOW() - INTERVAL '5 minutes' AND attempts >= 5"
    ).execute(&mut *transaction).await;
    if let Err(error) = exhausted { tracing::error!(%error, "Could not finalize exhausted notification jobs"); return Vec::new(); }

    let rows = match sqlx::query_as::<_, EmailJob>(
        "WITH next_jobs AS (
            SELECT id
              FROM notification_email_outbox
             WHERE (status = 'queued' AND available_at <= NOW() AND attempts < 5
                    AND (first_provider_attempt_at IS NULL OR first_provider_attempt_at >= NOW() - INTERVAL '24 hours'))
                OR (status = 'processing' AND locked_at < NOW() - INTERVAL '5 minutes' AND attempts < 5
                    AND (first_provider_attempt_at IS NULL OR first_provider_attempt_at >= NOW() - INTERVAL '24 hours'))
             ORDER BY available_at, created_at
             FOR UPDATE SKIP LOCKED
             LIMIT 10
         )
         UPDATE notification_email_outbox outbox
            SET status = 'processing',
                attempts = attempts + 1,
                locked_at = NOW(),
                first_provider_attempt_at = COALESCE(first_provider_attempt_at, NOW()),
                updated_at = NOW()
           FROM next_jobs
          WHERE outbox.id = next_jobs.id
         RETURNING outbox.id, outbox.notification_id, outbox.recipient_user_id, outbox.attempts",
    )
    .fetch_all(&mut *transaction)
    .await {
        Ok(rows) => rows,
        Err(error) => {
            tracing::error!(%error, "Could not claim notification email jobs");
            return Vec::new();
        }
    };

    if let Err(error) = transaction.commit().await {
        tracing::error!(%error, "Could not commit notification email claims");
        return Vec::new();
    }
    rows
}

async fn update_email_job(
    state: &AppState,
    job: &EmailJob,
    success: bool,
    error_message: Option<String>,
) {
    if success {
        if let Err(error) = sqlx::query(
            "UPDATE notification_email_outbox
                SET status='sent', sent_at=NOW(), locked_at=NULL, last_error=NULL, updated_at=NOW()
              WHERE id=$1 AND status='processing' AND attempts=$2",
        )
        .bind(job.id)
        .bind(job.attempts)
        .execute(&state.db)
        .await {
            tracing::error!(%error, job_id=%job.id, "Could not mark notification email as sent");
        }
        return;
    }

    let terminal = job.attempts >= 5;
    let retry_seconds = (60_i64 * 2_i64.pow((job.attempts.saturating_sub(1)).clamp(0, 6) as u32)).min(3600);
    let status = if terminal { "failed" } else { "queued" };
    if let Err(error) = sqlx::query(
        "UPDATE notification_email_outbox
            SET status=$2,
                available_at=CASE WHEN $2='queued' THEN NOW()+make_interval(secs=>$3) ELSE available_at END,
                locked_at=NULL,
                last_error=$4,
                updated_at=NOW()
          WHERE id=$1 AND status='processing' AND attempts=$5",
    )
    .bind(job.id)
    .bind(status)
    .bind(retry_seconds as f64)
    .bind(error_message.unwrap_or_else(|| "Email provider request failed".to_string()))
    .bind(job.attempts)
    .execute(&state.db)
    .await {
        tracing::error!(%error, job_id=%job.id, "Could not update failed notification email");
    }
}

async fn suppress_email_job(state: &AppState, job: &EmailJob, reason: &'static str) {
    if let Err(error) = sqlx::query(
        "UPDATE notification_email_outbox
            SET status='suppressed', locked_at=NULL, last_error=$2, updated_at=NOW()
          WHERE id=$1 AND status='processing' AND attempts=$3",
    )
    .bind(job.id)
    .bind(reason)
    .bind(job.attempts)
    .execute(&state.db)
    .await {
        tracing::error!(%error, job_id=%job.id, "Could not suppress notification email");
    }
}

async fn send_one(
    state: &AppState,
    client: &Client,
    api_key: &str,
    sender: &str,
    job: &EmailJob,
) {
    // Hold the outbox row lock through the provider request. Preference changes
    // suppress this row in the same transaction, so they cannot race between the
    // final eligibility check and dispatch. A request already in flight is allowed
    // to finish before the preference change can commit.
    let mut transaction = match state.db.begin().await {
        Ok(transaction) => transaction,
        Err(error) => {
            tracing::error!(%error, notification_id=%job.notification_id, "Could not begin email dispatch");
            update_email_job(state, job, false, Some("Could not begin email dispatch".to_string())).await;
            return;
        }
    };

    // Calendar moves lock the event before updating its notification scope.
    // Take the same lock first so a reminder is sent wholly before the move or
    // re-authorized wholly after it, never against a stale board assignment.
    let calendar_event_lock = sqlx::query(
        "SELECT e.id
           FROM notifications n
           JOIN calendar_events e ON e.id=n.resource_id AND e.workspace_id=n.workspace_id
          WHERE n.id=$1 AND n.recipient_user_id=$2
            AND n.resource_type='calendar_event'
            AND n.notification_type IN ('calendar_invitation','calendar_reminder')
          FOR SHARE OF e"
    )
    .bind(job.notification_id)
    .bind(job.recipient_user_id)
    .fetch_optional(&mut *transaction)
    .await;
    if let Err(error) = calendar_event_lock {
        drop(transaction);
        tracing::error!(%error, notification_id=%job.notification_id, "Could not lock calendar event during email authorization");
        update_email_job(state, job, false, Some("Could not verify current calendar event scope".to_string())).await;
        return;
    }

    let content = sqlx::query_as::<_, EmailContent>(
        "SELECT u.email AS recipient_email, n.title, n.body,
                COALESCE(np.email_enabled,FALSE) AS email_enabled
           FROM notifications n
           JOIN users u ON u.id=n.recipient_user_id
           LEFT JOIN workspace_members wm
             ON wm.workspace_id=n.workspace_id AND wm.user_id=n.recipient_user_id
           LEFT JOIN notification_preferences np
             ON np.user_id=n.recipient_user_id AND np.notification_type=n.notification_type
           JOIN notification_email_outbox outbox
             ON outbox.notification_id=n.id AND outbox.recipient_user_id=n.recipient_user_id
          WHERE n.id=$1 AND n.recipient_user_id=$2
            AND outbox.id=$3 AND outbox.status='processing' AND outbox.attempts=$4
            AND (
                (n.board_id IS NOT NULL AND wm.user_id IS NOT NULL AND EXISTS(
                    SELECT 1 FROM boards b
                     WHERE b.id=n.board_id AND b.workspace_id=n.workspace_id
                       AND (
                            wm.role IN ('owner','admin')
                            OR EXISTS(
                                SELECT 1 FROM board_members bm
                                 WHERE bm.board_id=b.id AND bm.user_id=n.recipient_user_id
                            )
                       )
                )
                AND (
                    n.notification_type NOT IN ('calendar_invitation','calendar_reminder')
                    OR (
                        n.resource_type='calendar_event'
                        AND EXISTS (
                            SELECT 1 FROM calendar_events e
                            JOIN calendar_event_attendees a ON a.event_id=e.id
                             WHERE e.id=n.resource_id AND e.workspace_id=n.workspace_id
                               AND e.board_id=n.board_id AND a.user_id=n.recipient_user_id
                               AND a.response <> 'declined'
                        )
                    )
                ))
                OR (n.notification_type='workspace_invitation' AND EXISTS(
                    SELECT 1 FROM invitations i
                     WHERE i.id=n.resource_id AND i.workspace_id=n.workspace_id
                       AND lower(i.email)=lower(u.email)
                       AND i.revoked_at IS NULL AND i.expires_at>NOW() AND i.accepted_at IS NULL
                ))
                OR (
                    n.board_id IS NULL AND wm.user_id IS NOT NULL AND (
                        (
                            n.notification_type IN ('calendar_invitation','calendar_reminder')
                            AND n.resource_type='calendar_event'
                            AND EXISTS (
                                SELECT 1 FROM calendar_events e
                                JOIN calendar_event_attendees a ON a.event_id=e.id
                                 WHERE e.id=n.resource_id AND e.workspace_id=n.workspace_id
                                   AND e.board_id IS NULL AND a.user_id=$2
                                   AND a.response <> 'declined'
                            )
                        )
                        OR (
                            n.notification_type='task_assigned'
                            AND n.resource_type='meeting_action_item'
                            AND EXISTS (
                                SELECT 1 FROM meeting_note_action_items ai
                                JOIN meeting_notes mn ON mn.id=ai.meeting_note_id
                                 WHERE ai.id=n.resource_id AND ai.workspace_id=n.workspace_id
                                   AND ai.assigned_to=$2 AND mn.board_id IS NULL
                            )
                        )
                        OR (
                            n.notification_type='mention'
                            AND n.resource_type='chat_message'
                            AND EXISTS (
                                SELECT 1 FROM chat_messages cm
                                 WHERE cm.id=n.resource_id AND cm.workspace_id=n.workspace_id
                                   AND cm.board_id IS NULL AND cm.conversation_id IS NULL
                                   AND cm.deleted_at IS NULL
                            )
                        )
                    )
                )
            )
          FOR UPDATE OF outbox, n",
    )
    .bind(job.notification_id)
    .bind(job.recipient_user_id)
    .bind(job.id)
    .bind(job.attempts)
    .fetch_optional(&mut *transaction)
    .await;

    let content = match content {
        Ok(Some(content)) => content,
        Ok(None) => {
            if let Err(error) = sqlx::query(
                "UPDATE notification_email_outbox
                    SET status='suppressed', locked_at=NULL,
                        last_error='Notification or current workspace membership no longer exists', updated_at=NOW()
                  WHERE id=$1 AND status='processing' AND attempts=$2",
            )
            .bind(job.id)
            .bind(job.attempts)
            .execute(&mut *transaction)
            .await {
                tracing::error!(%error, job_id=%job.id, "Could not suppress ineligible email job");
            }
            if let Err(error) = transaction.commit().await {
                tracing::error!(%error, job_id=%job.id, "Could not commit email suppression");
            }
            return;
        }
        Err(error) => {
            drop(transaction);
            tracing::error!(%error, notification_id=%job.notification_id, "Could not load email notification");
            update_email_job(state, job, false, Some("Could not load notification".to_string())).await;
            return;
        }
    };

    if !content.email_enabled {
        if let Err(error) = sqlx::query(
            "UPDATE notification_email_outbox
                SET status='suppressed', locked_at=NULL,
                    last_error='Recipient disabled email notifications', updated_at=NOW()
              WHERE id=$1 AND status='processing' AND attempts=$2",
        )
        .bind(job.id)
        .bind(job.attempts)
        .execute(&mut *transaction)
        .await {
            tracing::error!(%error, job_id=%job.id, "Could not suppress disabled email job");
        }
        if let Err(error) = transaction.commit().await {
            tracing::error!(%error, job_id=%job.id, "Could not commit disabled email suppression");
        }
        return;
    }

    let body = format!(
        "{}\\n\\n{}\\n\\nOpen CampusForge Teams to review this update.",
        content.title, content.body
    );
    let request = ResendEmail {
        from: sender,
        to: [&content.recipient_email],
        subject: &content.title,
        text: &body,
    };
    let response = client
        .post("https://api.resend.com/emails")
        .bearer_auth(api_key)
        .header("Idempotency-Key", format!("campusforge-notification-{}", job.notification_id))
        .json(&request)
        .send()
        .await;

    let update = match response {
        Ok(response) if response.status().is_success() => {
            sqlx::query(
                "UPDATE notification_email_outbox
                    SET status='sent', sent_at=NOW(), locked_at=NULL, last_error=NULL, updated_at=NOW()
                  WHERE id=$1 AND status='processing' AND attempts=$2",
            )
            .bind(job.id)
            .bind(job.attempts)
            .execute(&mut *transaction)
            .await
        }
        Ok(response) => {
            let status = response.status();
            tracing::warn!(%status, notification_id=%job.notification_id, attempt=job.attempts, "Email provider rejected notification");
            let terminal = job.attempts >= 5;
            let next_status = if terminal { "failed" } else { "queued" };
            let retry_seconds = (60_i64 * 2_i64.pow((job.attempts.saturating_sub(1)).clamp(0, 6) as u32)).min(3600);
            sqlx::query(
                "UPDATE notification_email_outbox
                    SET status=$2,
                        available_at=CASE WHEN $2='queued' THEN statement_timestamp()+make_interval(secs=>$3) ELSE available_at END,
                        locked_at=NULL, last_error=$4, updated_at=NOW()
                  WHERE id=$1 AND status='processing' AND attempts=$5",
            )
            .bind(job.id)
            .bind(next_status)
            .bind(retry_seconds as f64)
            .bind(format!("Email provider returned HTTP {status}"))
            .bind(job.attempts)
            .execute(&mut *transaction)
            .await
        }
        Err(error) => {
            tracing::warn!(%error, notification_id=%job.notification_id, attempt=job.attempts, "Email provider request failed");
            let terminal = job.attempts >= 5;
            let next_status = if terminal { "failed" } else { "queued" };
            let retry_seconds = (60_i64 * 2_i64.pow((job.attempts.saturating_sub(1)).clamp(0, 6) as u32)).min(3600);
            sqlx::query(
                "UPDATE notification_email_outbox
                    SET status=$2,
                        available_at=CASE WHEN $2='queued' THEN statement_timestamp()+make_interval(secs=>$3) ELSE available_at END,
                        locked_at=NULL, last_error='Email provider request failed', updated_at=NOW()
                  WHERE id=$1 AND status='processing' AND attempts=$4",
            )
            .bind(job.id)
            .bind(next_status)
            .bind(retry_seconds as f64)
            .bind(job.attempts)
            .execute(&mut *transaction)
            .await
        }
    };

    if let Err(error) = update {
        tracing::error!(%error, job_id=%job.id, "Could not persist email delivery result");
        return;
    }
    if let Err(error) = transaction.commit().await {
        tracing::error!(%error, job_id=%job.id, "Could not commit email delivery result");
    }
}

async fn deliver_batch(state: &AppState, client: &Client, api_key: &str, sender: &str) {
    let jobs = {
        let _maintenance_guard = state.maintenance_jobs.lock().await;
        claim_email_jobs(state).await
    };
    for job in jobs {
        send_one(state, client, api_key, sender, &job).await;
    }
}

pub async fn run_email_worker(state: AppState) {
    let mut ticker = interval(StdDuration::from_secs(20));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let client = match Client::builder()
        .timeout(StdDuration::from_secs(15))
        .user_agent("CampusForgeTeams/1.0")
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            tracing::error!(%error, "Could not initialize email HTTP client");
            return;
        }
    };

    loop {
        ticker.tick().await;
        let api_key = match env::var("RESEND_API_KEY") {
            Ok(value) if !value.trim().is_empty() => value,
            _ => continue,
        };
        let sender = match env::var("EMAIL_FROM") {
            Ok(value) if !value.trim().is_empty() => value,
            _ => continue,
        };
        deliver_batch(&state, &client, &api_key, &sender).await;
    }
}
