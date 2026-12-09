-- Owner: Francis Philip | Purpose: Define the FreshTrack views, including v_batch_expiry_risk.
-- Target Engine: MySQL 8.0+ (InnoDB)
--
-- Views defined in this file:
--   1. v_batch_expiry_risk - Deterministic batch-level expiry risk scoring using
--      MySQL 8.0 window functions (7-day rolling daily burn rate, Days of Stock
--      vs. Days to Expiry, projected waste units/value, and 5-tier risk labels).
--
-- Risk Tiers (exact labels used by the Expiry Dashboard & Batch Risk Table):
--   - Expired  : Past expiration date (days_to_expiry < 0) or batch_status = 'Expired'
--   - Critical : Expires within 3 days, OR expires within 5 days with severe
--                overstock (days_of_stock > 2 * days_to_expiry)
--   - At Risk  : Current rolling burn rate will not clear stock before expiry
--                (days_of_stock > days_to_expiry)
--   - Use Soon : On pace to clear (or newly received) with <= 21 days to expiry
--   - Fresh    : More than 21 days to expiry and not projected to spoil

USE freshtrack;

DROP VIEW IF EXISTS v_batch_expiry_risk;

-- =============================================================================
-- 1. v_batch_expiry_risk
--    Evaluates every on-hand (non-depleted) inventory batch by combining:
--      a) Daily non-voided deduction totals per batch (is_voided = FALSE)
--      b) 7-day calendar rolling average burn rate via AVG() OVER (...)
--      c) Days to Expiry vs. Days of Stock comparison
--      d) Projected waste units and projected waste cost (valued at unit_cost)
--      e) 5-tier risk classification via deterministic CASE logic
-- =============================================================================
CREATE OR REPLACE SQL SECURITY INVOKER VIEW v_batch_expiry_risk AS
WITH daily_batch_deductions AS (
    -- Aggregate non-voided stock outflows per batch and calendar day.
    -- Uses idx_txn_batch_time (batch_id, transaction_timestamp).
    SELECT
        t.batch_id,
        DATE(t.transaction_timestamp) AS txn_date,
        SUM(t.quantity_deducted)      AS daily_qty_deducted
    FROM Stock_Deduction_Transactions t
    WHERE t.is_voided = FALSE
    GROUP BY t.batch_id, DATE(t.transaction_timestamp)
),
rolling_burn_rates AS (
    -- Compute a 7-day rolling average daily burn rate per batch using a
    -- calendar-aware RANGE window frame, then rank by most recent activity.
    SELECT
        d.batch_id,
        d.txn_date,
        AVG(d.daily_qty_deducted) OVER (
            PARTITION BY d.batch_id
            ORDER BY d.txn_date
            RANGE BETWEEN INTERVAL 6 DAY PRECEDING AND CURRENT ROW
        ) AS rolling_7d_burn_rate,
        ROW_NUMBER() OVER (
            PARTITION BY d.batch_id
            ORDER BY d.txn_date DESC
        ) AS rn
    FROM daily_batch_deductions d
),
latest_burn_rates AS (
    -- Retain the latest rolling 7-day burn rate per batch (1 row per batch).
    SELECT
        batch_id,
        ROUND(rolling_7d_burn_rate, 2) AS avg_daily_burn_rate,
        txn_date                       AS last_deduction_date
    FROM rolling_burn_rates
    WHERE rn = 1
),
batch_metrics AS (
    -- Join on-hand batches with product/category metadata and compute core
    -- shelf-life and stock-coverage metrics.
    SELECT
        b.batch_id,
        b.batch_number,
        p.product_id,
        p.sku,
        p.product_name,
        c.category_id,
        c.category_name,
        p.unit_of_measure,
        b.supplier_name,
        b.manufacturing_date,
        b.expiration_date,
        b.initial_quantity,
        b.remaining_quantity,
        b.unit_cost,
        COALESCE(b.current_selling_price, p.unit_price) AS effective_selling_price,
        b.batch_status,
        DATEDIFF(b.expiration_date, CURDATE())          AS days_to_expiry,
        COALESCE(lbr.avg_daily_burn_rate, 0.00)         AS avg_daily_burn_rate,
        CASE
            WHEN COALESCE(lbr.avg_daily_burn_rate, 0) > 0
                THEN ROUND(b.remaining_quantity / lbr.avg_daily_burn_rate, 2)
            ELSE NULL
        END                                             AS days_of_stock,
        CASE
            WHEN b.batch_status = 'Expired' OR DATEDIFF(b.expiration_date, CURDATE()) < 0
                THEN b.remaining_quantity
            WHEN COALESCE(lbr.avg_daily_burn_rate, 0) > 0
                THEN GREATEST(
                    0,
                    ROUND(
                        b.remaining_quantity
                        - (lbr.avg_daily_burn_rate * DATEDIFF(b.expiration_date, CURDATE())),
                        0
                    )
                )
            ELSE 0
        END                                             AS projected_waste_units,
        lbr.last_deduction_date
    FROM Inventory_Batches b
    JOIN Products p
      ON p.product_id = b.product_id
    JOIN Categories c
      ON c.category_id = p.category_id
    LEFT JOIN latest_burn_rates lbr
      ON lbr.batch_id = b.batch_id
    WHERE b.remaining_quantity > 0
      AND b.batch_status <> 'Depleted'
)
SELECT
    bm.batch_id,
    bm.batch_number,
    bm.product_id,
    bm.sku,
    bm.product_name,
    bm.category_id,
    bm.category_name,
    bm.unit_of_measure,
    bm.supplier_name,
    bm.manufacturing_date,
    bm.expiration_date,
    bm.initial_quantity,
    bm.remaining_quantity,
    bm.unit_cost,
    bm.effective_selling_price,
    bm.batch_status,
    bm.days_to_expiry,
    bm.avg_daily_burn_rate,
    bm.days_of_stock,
    bm.projected_waste_units,
    ROUND(bm.projected_waste_units * bm.unit_cost, 2) AS projected_waste_value,
    CASE
        WHEN bm.batch_status = 'Expired' OR bm.days_to_expiry < 0
            THEN 'Expired'
        WHEN bm.days_to_expiry <= 3
             OR (
                 bm.days_of_stock IS NOT NULL
                 AND bm.days_of_stock > (bm.days_to_expiry * 2)
                 AND bm.days_to_expiry <= 5
             )
            THEN 'Critical'
        WHEN bm.days_of_stock IS NOT NULL
             AND bm.days_of_stock > bm.days_to_expiry
            THEN 'At Risk'
        WHEN bm.days_to_expiry <= 21
            THEN 'Use Soon'
        ELSE 'Fresh'
    END AS risk_tier,
    bm.last_deduction_date
FROM batch_metrics bm;
