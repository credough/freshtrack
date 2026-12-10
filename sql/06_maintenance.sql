-- Owner: Kezia | Purpose: Define database maintenance tasks.
-- Target Engine: MySQL 8.0+ (InnoDB)
--
-- Objects defined in this file:
--   1. summary_monthly_spoilage_and_demand - Pre-aggregated monthly rollup table
--      for fast Monthly Reports queries (sales vs. spoilage/donations & top movers).
--   2. sp_refresh_monthly_summary          - Idempotent, atomic refresh procedure
--      for summary_monthly_spoilage_and_demand (safe to run repeatedly).
--   3. evt_daily_evaluate_batch_statuses   - Daily MySQL Event calling
--      sp_evaluate_batch_statuses() from sql/03_procedures.sql.
--   4. evt_refresh_monthly_summary         - Daily MySQL Event calling
--      sp_refresh_monthly_summary() to keep monthly rollups current.
--
-- Idempotency:
--   Safe to execute via scripts/rebuild.sql or standalone multiple times
--   (uses CREATE TABLE IF NOT EXISTS, DROP PROCEDURE IF EXISTS, DROP EVENT IF EXISTS,
--   and key-guarded writes compatible with MySQL Workbench SQL_SAFE_UPDATES = 1).

USE freshtrack;

-- =============================================================================
-- 1. Enable MySQL Event Scheduler
--    Also enabled in sql/00_setup.sql; repeated here so standalone execution
--    of sql/06_maintenance.sql guarantees scheduled events are active.
--    Note: Requires SYSTEM_VARIABLES_ADMIN or SUPER privilege (e.g., root).
--          To persist across MySQL restarts, add `event_scheduler=ON` under
--          [mysqld] in my.ini (Windows) or my.cnf (Linux/macOS).
-- =============================================================================
SET GLOBAL event_scheduler = ON;

-- =============================================================================
-- 2. Summary Table: summary_monthly_spoilage_and_demand
--    Stores monthly demand and non-retail outflow rollups per product/category:
--      - total_sales_qty     : Non-voided 'Point of Sale' units sold
--      - total_sales_revenue : Non-voided 'Point of Sale' gross revenue
--      - discarded_qty       : Units logged as 'Discarded' in Disposal_And_Donations
--      - donated_qty         : Units logged as 'Donated' in Disposal_And_Donations
--      - liquidated_qty      : Units logged as 'Liquidated' in Disposal_And_Donations
--
--    Key & Index Design:
--      - PRIMARY KEY (report_year, report_month, product_id) enforces uniqueness
--        per period/product and clusters rows by reporting month in InnoDB.
--      - idx_summary_period_category accelerates monthly category comparisons
--        (sales vs. discarded/donated/liquidated by category).
--      - idx_summary_period_top_sales uses a MySQL 8.0 descending index to serve
--        "Top-Moving Products" queries without filesort.
--      - idx_summary_period_spoilage accelerates "Highest Spoilage/Waste" rankings.
--      - idx_summary_product_period supports multi-month product trend lookups
--        and serves as the supporting index for fk_summary_product.
-- =============================================================================
CREATE TABLE IF NOT EXISTS summary_monthly_spoilage_and_demand (
    report_year          SMALLINT       NOT NULL,
    report_month         TINYINT        NOT NULL,
    product_id           INT            NOT NULL,
    category_id          INT            NOT NULL,
    sku                  VARCHAR(50)    NOT NULL,
    product_name         VARCHAR(150)   NOT NULL,
    category_name        VARCHAR(100)   NOT NULL,
    total_sales_qty      INT            NOT NULL DEFAULT 0,
    total_sales_revenue  DECIMAL(14,2)  NOT NULL DEFAULT 0.00,
    discarded_qty        INT            NOT NULL DEFAULT 0,
    donated_qty          INT            NOT NULL DEFAULT 0,
    liquidated_qty       INT            NOT NULL DEFAULT 0,
    last_refreshed_at    TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (report_year, report_month, product_id),

    KEY idx_summary_period_category  (report_year, report_month, category_id),
    KEY idx_summary_period_top_sales (report_year, report_month, total_sales_qty DESC),
    KEY idx_summary_period_spoilage  (report_year, report_month, discarded_qty DESC, donated_qty DESC),
    KEY idx_summary_product_period   (product_id, report_year, report_month),
    KEY idx_summary_category         (category_id),

    CONSTRAINT fk_summary_product  FOREIGN KEY (product_id)  REFERENCES Products(product_id),
    CONSTRAINT fk_summary_category FOREIGN KEY (category_id) REFERENCES Categories(category_id),

    CONSTRAINT chk_summary_year       CHECK (report_year BETWEEN 2000 AND 2100),
    CONSTRAINT chk_summary_month      CHECK (report_month BETWEEN 1 AND 12),
    CONSTRAINT chk_summary_sales_qty  CHECK (total_sales_qty >= 0),
    CONSTRAINT chk_summary_sales_rev  CHECK (total_sales_revenue >= 0),
    CONSTRAINT chk_summary_discarded  CHECK (discarded_qty >= 0),
    CONSTRAINT chk_summary_donated    CHECK (donated_qty >= 0),
    CONSTRAINT chk_summary_liquidated CHECK (liquidated_qty >= 0)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

-- =============================================================================
-- 3. Stored Procedure: sp_refresh_monthly_summary
--    Atomically and idempotently rebuilds summary_monthly_spoilage_and_demand:
--      - Excludes voided sales (is_voided = FALSE) and counts only retail sales
--        (deduction_type = 'Point of Sale') for sales volume and revenue.
--      - Aggregates 'Discarded', 'Donated', and 'Liquidated' quantities from
--        Disposal_And_Donations by calendar year/month of logged_at.
--      - Uses a UNION of active (year, month, product_id) keys so months with
--        only sales OR only disposals/donations are never dropped or double-counted.
--      - Uses transactional DELETE (key-guarded WHERE report_year > 0 for
--        SQL_SAFE_UPDATES = 1) + INSERT inside START TRANSACTION ... COMMIT
--        instead of TRUNCATE TABLE so:
--          1) InnoDB MVCC readers never see an empty table mid-refresh,
--          2) Any error rolls back cleanly leaving prior data intact,
--          3) Stale rows from later-voided transactions are cleanly removed,
--          4) Repeated runs never create duplicate rows.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_refresh_monthly_summary;

DELIMITER //

CREATE PROCEDURE sp_refresh_monthly_summary()
SQL SECURITY DEFINER
BEGIN
    DECLARE v_in_transaction BOOLEAN DEFAULT FALSE;
    DECLARE v_refresh_ts     TIMESTAMP DEFAULT CURRENT_TIMESTAMP;

    -- Roll back on any SQL failure so existing summary data remains intact.
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        IF v_in_transaction THEN
            ROLLBACK;
        END IF;
        RESIGNAL;
    END;

    SET v_refresh_ts = CURRENT_TIMESTAMP;
    SET v_in_transaction = TRUE;
    START TRANSACTION;

    -- Transactional clear (unlike TRUNCATE TABLE, does not implicitly commit).
    DELETE FROM summary_monthly_spoilage_and_demand
    WHERE report_year > 0;

    INSERT INTO summary_monthly_spoilage_and_demand (
        report_year,
        report_month,
        product_id,
        category_id,
        sku,
        product_name,
        category_name,
        total_sales_qty,
        total_sales_revenue,
        discarded_qty,
        donated_qty,
        liquidated_qty,
        last_refreshed_at
    )
    WITH monthly_sales AS (
        -- Aggregate non-voided Point of Sale transactions per month and product.
        SELECT
            YEAR(t.transaction_timestamp)  AS report_year,
            MONTH(t.transaction_timestamp) AS report_month,
            b.product_id                   AS product_id,
            SUM(t.quantity_deducted)       AS total_sales_qty,
            ROUND(
                SUM(t.quantity_deducted * COALESCE(t.unit_price, p.unit_price)),
                2
            )                              AS total_sales_revenue
        FROM Stock_Deduction_Transactions t
        JOIN Inventory_Batches b
          ON b.batch_id = t.batch_id
        JOIN Products p
          ON p.product_id = b.product_id
        WHERE t.is_voided = FALSE
          AND t.deduction_type = 'Point of Sale'
        GROUP BY
            YEAR(t.transaction_timestamp),
            MONTH(t.transaction_timestamp),
            b.product_id
    ),
    monthly_disposals AS (
        -- Aggregate non-retail outflows by action_taken per month and product.
        SELECT
            YEAR(d.logged_at)  AS report_year,
            MONTH(d.logged_at) AS report_month,
            b.product_id       AS product_id,
            SUM(CASE WHEN d.action_taken = 'Discarded'  THEN d.quantity_removed ELSE 0 END) AS discarded_qty,
            SUM(CASE WHEN d.action_taken = 'Donated'    THEN d.quantity_removed ELSE 0 END) AS donated_qty,
            SUM(CASE WHEN d.action_taken = 'Liquidated' THEN d.quantity_removed ELSE 0 END) AS liquidated_qty
        FROM Disposal_And_Donations d
        JOIN Inventory_Batches b
          ON b.batch_id = d.batch_id
        GROUP BY
            YEAR(d.logged_at),
            MONTH(d.logged_at),
            b.product_id
    ),
    active_periods AS (
        -- Emulate FULL OUTER JOIN in MySQL 8.0 so periods with only sales or
        -- only disposals/donations are both captured without double-counting.
        SELECT report_year, report_month, product_id FROM monthly_sales
        UNION
        SELECT report_year, report_month, product_id FROM monthly_disposals
    )
    SELECT
        ap.report_year,
        ap.report_month,
        p.product_id,
        c.category_id,
        p.sku,
        p.product_name,
        c.category_name,
        COALESCE(ms.total_sales_qty, 0)        AS total_sales_qty,
        COALESCE(ms.total_sales_revenue, 0.00) AS total_sales_revenue,
        COALESCE(md.discarded_qty, 0)          AS discarded_qty,
        COALESCE(md.donated_qty, 0)            AS donated_qty,
        COALESCE(md.liquidated_qty, 0)         AS liquidated_qty,
        v_refresh_ts                           AS last_refreshed_at
    FROM active_periods ap
    JOIN Products p
      ON p.product_id = ap.product_id
    JOIN Categories c
      ON c.category_id = p.category_id
    LEFT JOIN monthly_sales ms
      ON ms.report_year  = ap.report_year
     AND ms.report_month = ap.report_month
     AND ms.product_id   = ap.product_id
    LEFT JOIN monthly_disposals md
      ON md.report_year  = ap.report_year
     AND md.report_month = ap.report_month
     AND md.product_id   = ap.product_id;

    COMMIT;
    SET v_in_transaction = FALSE;
END //

DELIMITER ;

-- Initial population from the seeded data (safe to re-run).
CALL sp_refresh_monthly_summary();

-- =============================================================================
-- 4. MySQL Scheduled Events
--    - evt_daily_evaluate_batch_statuses runs daily at 00:05 to mark expired /
--      depleted batches and apply Alert_Configurations markdowns/near-expiry flags.
--    - evt_refresh_monthly_summary runs daily at 00:15 (staggered 10 minutes
--      after batch evaluation to avoid contention) to refresh monthly rollups.
--    - Both use dynamic future STARTS timestamps so re-running never emits
--      "Event execution time is in the past" warnings.
-- =============================================================================
DROP EVENT IF EXISTS evt_daily_evaluate_batch_statuses;
DROP EVENT IF EXISTS evt_refresh_monthly_summary;

CREATE EVENT evt_daily_evaluate_batch_statuses
    ON SCHEDULE EVERY 1 DAY
    STARTS (TIMESTAMP(CURRENT_DATE) + INTERVAL 1 DAY + INTERVAL 5 MINUTE)
    ON COMPLETION PRESERVE
    ENABLE
    COMMENT 'Daily expiry maintenance: invokes sp_evaluate_batch_statuses() from sql/03_procedures.sql.'
DO
    CALL sp_evaluate_batch_statuses();

CREATE EVENT evt_refresh_monthly_summary
    ON SCHEDULE EVERY 1 DAY
    STARTS (TIMESTAMP(CURRENT_DATE) + INTERVAL 1 DAY + INTERVAL 15 MINUTE)
    ON COMPLETION PRESERVE
    ENABLE
    COMMENT 'Daily rollup refresh: invokes sp_refresh_monthly_summary() to update monthly reporting metrics.'
DO
    CALL sp_refresh_monthly_summary();

-- =============================================================================
-- 5. Verification Checks
-- =============================================================================
SHOW VARIABLES LIKE 'event_scheduler';
SHOW EVENTS FROM freshtrack;

SELECT
    COUNT(*)                  AS summary_rows,
    SUM(total_sales_qty)      AS total_sales_units,
    SUM(total_sales_revenue)  AS total_sales_revenue,
    SUM(discarded_qty)        AS total_discarded_units,
    SUM(donated_qty)          AS total_donated_units,
    SUM(liquidated_qty)       AS total_liquidated_units,
    MAX(last_refreshed_at)    AS last_refreshed_at
FROM summary_monthly_spoilage_and_demand;
