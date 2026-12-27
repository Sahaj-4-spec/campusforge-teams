use sqlx::{postgres::PgPoolOptions, PgPool, Row};
use std::time::Duration;
use url::Url;

/// Convert Neon transaction-pooler URLs to their direct endpoint for session-bound
/// PostgreSQL features such as LISTEN. Non-Neon and already-direct URLs are unchanged.
pub fn session_affine_database_url(database_url: &str) -> Result<String, url::ParseError> {
    let mut parsed = Url::parse(database_url)?;
    let Some(host) = parsed.host_str().map(str::to_owned) else {
        return Ok(parsed.to_string());
    };
    let Some((endpoint, region_host)) = host.split_once('.') else {
        return Ok(parsed.to_string());
    };

    // Neon pooled endpoints use an endpoint label ending in "-pooler".
    // LISTEN subscriptions must remain on one PostgreSQL server session.
    if endpoint.starts_with("ep-") {
        if let Some(direct_endpoint) = endpoint.strip_suffix("-pooler") {
            parsed.set_host(Some(&format!("{direct_endpoint}.{region_host}")))?;
        }
    }

    Ok(parsed.to_string())
}

/// Open a PostgreSQL pool for normal application queries without schema-owner privileges.
pub async fn connect(database_url: &str) -> Result<PgPool, sqlx::Error> {
    PgPoolOptions::new()
        .max_connections(10)
        .min_connections(1)
        .acquire_timeout(Duration::from_secs(10))
        .connect(database_url)
        .await
}

/// A small direct/session-affine pool for PostgreSQL features that do not work
/// through Neon PgBouncer transaction pooling, such as LISTEN and NOTIFY.
pub async fn connect_session_affine(database_url: &str) -> Result<PgPool, sqlx::Error> {
    PgPoolOptions::new()
        .max_connections(2)
        .min_connections(1)
        .acquire_timeout(Duration::from_secs(10))
        .connect(database_url)
        .await
}

/// Apply pending SQLx migrations using a protected release credential.
/// The long-running API should use `connect` with a DML-only runtime role.
pub async fn connect_and_migrate(database_url: &str) -> Result<PgPool, sqlx::Error> {
    let pool = connect(database_url).await?;
    let mut migrator = sqlx::migrate!("./migrations");
    migrator.set_ignore_missing(true);
    migrator.run(&pool).await?;
    Ok(pool)
}

#[cfg(test)]
mod session_affine_url_tests {
    use super::session_affine_database_url;
    use url::Url;

    #[test]
    fn neon_pooled_endpoint_is_converted_to_the_matching_direct_endpoint() {
        let pooled = "postgresql://runtime:secret@ep-calm-king-bbli5jml-pooler.c-15.us-east-1.aws.neon.tech/campusforge_release_preview?sslmode=require&channel_binding=require";
        let direct = session_affine_database_url(pooled).expect("valid PostgreSQL URL");
        let parsed = Url::parse(&direct).expect("converted URL remains valid");

        assert_eq!(
            parsed.host_str(),
            Some("ep-calm-king-bbli5jml.c-15.us-east-1.aws.neon.tech")
        );
        assert_eq!(parsed.path(), "/campusforge_release_preview");
        assert_eq!(
            parsed.query_pairs().find(|(key, _)| key == "sslmode").unwrap().1,
            "require"
        );
        assert_eq!(
            parsed.query_pairs().find(|(key, _)| key == "channel_binding").unwrap().1,
            "require"
        );
        assert!(parsed.password().is_some());
    }

    #[test]
    fn direct_neon_endpoint_is_left_unchanged() {
        let direct = "postgresql://runtime:secret@ep-calm-king-bbli5jml.c-15.us-east-1.aws.neon.tech/campusforge_release_preview?sslmode=verify-full";
        assert_eq!(session_affine_database_url(direct).unwrap(), direct);
    }

    #[test]
    fn non_neon_database_urls_are_left_unchanged() {
        let other = "postgresql://runtime:secret@pgbouncer.example.com/app";
        assert_eq!(session_affine_database_url(other).unwrap(), other);
    }

    #[test]
    fn invalid_database_urls_are_rejected() {
        assert!(session_affine_database_url("not-a-database-url").is_err());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn rollback_compatible_runner_ignores_unknown_forward_migration_versions() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("Skipping migration rollback compatibility test: DATABASE_URL is not configured");
            return;
        };

        let pool = connect_and_migrate(&database_url)
            .await
            .expect("the test database should migrate successfully");

        // Simulate a newer release having recorded a forward migration that this
        // older binary does not embed. The compatibility runner must still start.
        let future_version = i64::MAX;
        sqlx::query(
            "INSERT INTO _sqlx_migrations
                (version, description, success, checksum, execution_time)
             VALUES ($1, 'simulated future migration', TRUE, $2, 0)",
        )
        .bind(future_version)
        .bind(vec![0_u8; 32])
        .execute(&pool)
        .await
        .expect("the simulated future migration should be recorded");

        let rollback_result = connect_and_migrate(&database_url).await;

        sqlx::query("DELETE FROM _sqlx_migrations WHERE version = $1")
            .bind(future_version)
            .execute(&pool)
            .await
            .expect("the simulated future migration row should be cleaned up");

        rollback_result.expect("older binary should tolerate an unknown forward migration version");
        pool.close().await;
    }
}

/// Non-secret connection identity for verifying the database target used by this API instance.
#[derive(Debug)]
pub struct DatabaseIdentity {
    pub database_name: String,
    pub database_user: String,
    pub server_address: Option<String>,
    pub server_port: Option<i32>,
    pub server_version: String,
}

/// Read non-secret identity fields from the active PostgreSQL pool.
pub async fn identify(pool: &PgPool) -> Result<DatabaseIdentity, sqlx::Error> {
    let row = sqlx::query(
        "SELECT
            current_database() AS database_name,
            current_user AS database_user,
            inet_server_addr()::text AS server_address,
            inet_server_port() AS server_port,
            current_setting('server_version') AS server_version"
    )
    .fetch_one(pool)
    .await?;

    Ok(DatabaseIdentity {
        database_name: row.try_get("database_name")?,
        database_user: row.try_get("database_user")?,
        server_address: row.try_get("server_address")?,
        server_port: row.try_get("server_port")?,
        server_version: row.try_get("server_version")?,
    })
}
