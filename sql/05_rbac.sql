-- Owner: Tamayo | Purpose: Configure role-based access control.
-- Target Engine: MySQL 8.0+
--
-- Provisions 4 MySQL roles matching Users.role_name in sql/01_schema.sql:
--   1. inventory_clerk     - Operational stock/batch/disposal work
--   2. warehouse_manager   - Broader inventory, catalog, alert rules, and SP execution
--   3. compliance_auditor  - Strictly read-only (SELECT) access for auditing
--   4. pos_service         - Minimal POS read + sp_fefo_deduct execution only

USE freshtrack;

-- -----------------------------------------------------------------------------
-- 1. Provision roles (idempotent)
-- -----------------------------------------------------------------------------
CREATE ROLE IF NOT EXISTS
    'inventory_clerk',
    'warehouse_manager',
    'compliance_auditor',
    'pos_service';

-- Reset existing grants so re-running this script never leaves stale permissions.
REVOKE ALL PRIVILEGES, GRANT OPTION
FROM 'inventory_clerk', 'warehouse_manager', 'compliance_auditor', 'pos_service';

-- -----------------------------------------------------------------------------
-- 2. inventory_clerk (operational stock receiving, disposals, FEFO adjustments)
--    - Can read catalog/alert rules, receive/update batches, log disposals,
--      and call sp_fefo_deduct (e.g., Internal Transfer / Adjustment).
--    - Cannot DELETE rows, alter schema, manage Users, or void POS sales.
-- -----------------------------------------------------------------------------
GRANT SELECT ON freshtrack.Categories TO 'inventory_clerk';
GRANT SELECT ON freshtrack.Products TO 'inventory_clerk';
GRANT SELECT, INSERT, UPDATE ON freshtrack.Inventory_Batches TO 'inventory_clerk';
GRANT SELECT ON freshtrack.Stock_Deduction_Transactions TO 'inventory_clerk';
GRANT SELECT ON freshtrack.Alert_Configurations TO 'inventory_clerk';
GRANT SELECT, INSERT ON freshtrack.Disposal_And_Donations TO 'inventory_clerk';
GRANT SELECT (user_id, username, full_name, role_name, is_active, created_at)
    ON freshtrack.Users TO 'inventory_clerk';
GRANT EXECUTE ON PROCEDURE freshtrack.sp_fefo_deduct TO 'inventory_clerk';

-- -----------------------------------------------------------------------------
-- 3. warehouse_manager (inventory, catalog, alert config, and SP management)
--    - Broader write access across core operational tables plus both procedures.
--    - Stock_Deduction_Transactions remains append-only except voiding via
--      is_voided; Disposal_And_Donations remains append-only (no UPDATE/DELETE).
--    - Cannot alter Users credentials or execute destructive DDL (DROP/ALTER).
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON freshtrack.Categories TO 'warehouse_manager';
GRANT SELECT, INSERT, UPDATE ON freshtrack.Products TO 'warehouse_manager';
GRANT SELECT, INSERT, UPDATE ON freshtrack.Inventory_Batches TO 'warehouse_manager';
GRANT SELECT, UPDATE (is_voided) ON freshtrack.Stock_Deduction_Transactions TO 'warehouse_manager';
GRANT SELECT, INSERT, UPDATE ON freshtrack.Alert_Configurations TO 'warehouse_manager';
GRANT SELECT, INSERT ON freshtrack.Disposal_And_Donations TO 'warehouse_manager';
GRANT SELECT (user_id, username, full_name, role_name, is_active, created_at)
    ON freshtrack.Users TO 'warehouse_manager';
GRANT EXECUTE ON PROCEDURE freshtrack.sp_fefo_deduct TO 'warehouse_manager';
GRANT EXECUTE ON PROCEDURE freshtrack.sp_evaluate_batch_statuses TO 'warehouse_manager';

-- -----------------------------------------------------------------------------
-- 4. compliance_auditor (strictly read-only auditing)
--    - Database-level SELECT covers all 7 base tables now and automatically
--      covers upcoming views/summary tables (v_batch_expiry_risk and
--      summary_monthly_spoilage_and_demand) without breaking blank rebuilds.
--    - Zero INSERT, UPDATE, DELETE, EXECUTE, or DDL privileges.
-- -----------------------------------------------------------------------------
GRANT SELECT ON freshtrack.* TO 'compliance_auditor';

-- -----------------------------------------------------------------------------
-- 5. pos_service (minimal POS terminal privileges)
--    - Can read products, categories, batches, and sale transaction records.
--    - Must deduct stock exclusively through sp_fefo_deduct (SQL SECURITY DEFINER),
--      preventing direct writes to Inventory_Batches or Stock_Deduction_Transactions.
-- -----------------------------------------------------------------------------
GRANT SELECT ON freshtrack.Categories TO 'pos_service';
GRANT SELECT ON freshtrack.Products TO 'pos_service';
GRANT SELECT ON freshtrack.Inventory_Batches TO 'pos_service';
GRANT SELECT ON freshtrack.Stock_Deduction_Transactions TO 'pos_service';
GRANT EXECUTE ON PROCEDURE freshtrack.sp_fefo_deduct TO 'pos_service';

-- -----------------------------------------------------------------------------
-- Optional DB user-to-role binding template (for PHP PDO / app service accounts):
--   CREATE USER IF NOT EXISTS 'freshtrack_pos'@'localhost' IDENTIFIED BY '<strong_password>';
--   GRANT 'pos_service' TO 'freshtrack_pos'@'localhost';
--   SET DEFAULT ROLE 'pos_service' TO 'freshtrack_pos'@'localhost';
-- -----------------------------------------------------------------------------

FLUSH PRIVILEGES;

-- -----------------------------------------------------------------------------
-- 6. Verification checks
-- -----------------------------------------------------------------------------
SHOW GRANTS FOR 'inventory_clerk';
SHOW GRANTS FOR 'warehouse_manager';
SHOW GRANTS FOR 'compliance_auditor';
SHOW GRANTS FOR 'pos_service';
