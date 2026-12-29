-- ============================================================================
-- StyleHub RFID Analytics — PostgreSQL Schema Rollback (Phase A)
-- Drops all 42 StyleHub tables in reverse dependency order.
-- Your local SQLite database (data/rfid_analytics.sqlite) remains untouched.
-- ============================================================================

BEGIN;

DROP TABLE IF EXISTS "user_roles" CASCADE;
DROP TABLE IF EXISTS "system_settings" CASCADE;
DROP TABLE IF EXISTS "signal_loss_events" CASCADE;
DROP TABLE IF EXISTS "schema_migrations" CASCADE;
DROP TABLE IF EXISTS "role_permissions" CASCADE;
DROP TABLE IF EXISTS "roles" CASCADE;
DROP TABLE IF EXISTS "rfid_events" CASCADE;
DROP TABLE IF EXISTS "reports" CASCADE;
DROP TABLE IF EXISTS "reader_zone_assignments" CASCADE;
DROP TABLE IF EXISTS "reader_heartbeats" CASCADE;
DROP TABLE IF EXISTS "permissions" CASCADE;
DROP TABLE IF EXISTS "password_reset_tokens" CASCADE;
DROP TABLE IF EXISTS "overhead_detections" CASCADE;
DROP TABLE IF EXISTS "overhead_products" CASCADE;
DROP TABLE IF EXISTS "overhead_readers" CASCADE;
DROP TABLE IF EXISTS "overhead_zones" CASCADE;
DROP TABLE IF EXISTS "notifications" CASCADE;
DROP TABLE IF EXISTS "mirror_events" CASCADE;
DROP TABLE IF EXISTS "mirror_sessions" CASCADE;
DROP TABLE IF EXISTS "trial_room_sessions" CASCADE;
DROP TABLE IF EXISTS "trial_rooms" CASCADE;
DROP TABLE IF EXISTS "login_attempts" CASCADE;
DROP TABLE IF EXISTS "inventory_records" CASCADE;
DROP TABLE IF EXISTS "interaction_sessions" CASCADE;
DROP TABLE IF EXISTS "rfid_readers" CASCADE;
DROP TABLE IF EXISTS "pos_transactions" CASCADE;
DROP TABLE IF EXISTS "rfid_tags" CASCADE;
DROP TABLE IF EXISTS "simulation_runs" CASCADE;
DROP TABLE IF EXISTS "product_variants" CASCADE;
DROP TABLE IF EXISTS "historical_daily_summaries" CASCADE;
DROP TABLE IF EXISTS "hardware_uid_scan_logs" CASCADE;
DROP TABLE IF EXISTS "sessions" CASCADE;
DROP TABLE IF EXISTS "hardware_rfid_uids" CASCADE;
DROP TABLE IF EXISTS "database_backups" CASCADE;
DROP TABLE IF EXISTS "audit_logs" CASCADE;
DROP TABLE IF EXISTS "analytics_snapshots" CASCADE;
DROP TABLE IF EXISTS "products" CASCADE;
DROP TABLE IF EXISTS "product_categories" CASCADE;
DROP TABLE IF EXISTS "store_zones" CASCADE;
DROP TABLE IF EXISTS "dataset_imports" CASCADE;
DROP TABLE IF EXISTS "users" CASCADE;
DROP TABLE IF EXISTS "stores" CASCADE;

COMMIT;