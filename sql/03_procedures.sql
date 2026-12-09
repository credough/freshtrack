-- Owner: Tamayo | Purpose: Define the FreshTrack stored procedures.
-- Target Engine: MySQL 8.0+ (InnoDB)
--
-- Procedures defined in this file:
--   1. sp_fefo_deduct             - Transactional FEFO stock deduction with row locking
--   2. sp_evaluate_batch_statuses - Idempotent daily expiry and alert evaluation

USE freshtrack;

DROP PROCEDURE IF EXISTS sp_fefo_deduct;
DROP PROCEDURE IF EXISTS sp_evaluate_batch_statuses;

DELIMITER //

-- =============================================================================
-- 1. sp_fefo_deduct
--    Deducts requested stock for a product using First-Expired, First-Out (FEFO)
--    ordering with InnoDB row-level locks (SELECT ... FOR UPDATE).
--
-- Parameters:
--   p_product_id     : Target product ID (> 0, active in Products)
--   p_quantity       : Units to deduct (> 0)
--   p_processed_by   : Operator user ID (> 0, active in Users)
--   p_sale_reference : POS receipt/reference (required for 'Point of Sale';
--                      optional/NULL for 'Internal Transfer' or 'Adjustment')
--   p_deduction_type : 'Point of Sale', 'Internal Transfer', or 'Adjustment'
--                      (pass NULL or '' to default to 'Point of Sale')
-- =============================================================================
CREATE PROCEDURE sp_fefo_deduct(
    IN p_product_id     INT,
    IN p_quantity       INT,
    IN p_processed_by   INT,
    IN p_sale_reference VARCHAR(50),
    IN p_deduction_type VARCHAR(20)
)
SQL SECURITY DEFINER
BEGIN
    DECLARE v_deduction_type     VARCHAR(20);
    DECLARE v_sale_reference     VARCHAR(50);
    DECLARE v_user_active        BOOLEAN DEFAULT NULL;
    DECLARE v_product_unit_price DECIMAL(10,2) DEFAULT NULL;
    DECLARE v_product_active     BOOLEAN DEFAULT NULL;
    DECLARE v_in_transaction     BOOLEAN DEFAULT FALSE;

    -- Roll back any open transaction on error and propagate the exact SQLSTATE/message.
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        IF v_in_transaction THEN
            ROLLBACK;
        END IF;
        RESIGNAL;
    END;

    -- MySQL 8.0 does not support DEFAULT values in stored procedure parameters,
    -- so NULL or blank deduction_type is normalized to 'Point of Sale' here.
    SET v_deduction_type = COALESCE(NULLIF(TRIM(p_deduction_type), ''), 'Point of Sale');
    SET v_sale_reference = NULLIF(TRIM(p_sale_reference), '');

    -- Validate caller inputs before starting a transaction.
    IF p_product_id IS NULL OR p_product_id <= 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Invalid product_id: must be a positive integer.';
    END IF;

    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Invalid quantity: must be greater than zero.';
    END IF;

    IF p_processed_by IS NULL OR p_processed_by <= 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Invalid processed_by: must be a positive user_id.';
    END IF;

    IF v_deduction_type NOT IN ('Point of Sale', 'Internal Transfer', 'Adjustment') THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Invalid deduction_type: allowed values are Point of Sale, Internal Transfer, or Adjustment.';
    END IF;

    -- Respect chk_txn_pos_required: Point of Sale requires non-NULL sale_reference.
    IF v_deduction_type = 'Point of Sale' AND v_sale_reference IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'sale_reference is required when deduction_type is Point of Sale.';
    END IF;

    -- Validate operator existence and active flag (MAX avoids 1329 No-data warning).
    SELECT MAX(is_active)
    INTO v_user_active
    FROM Users
    WHERE user_id = p_processed_by;

    IF v_user_active IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Processed-by user does not exist.';
    END IF;

    IF v_user_active = FALSE THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Processed-by user account is inactive.';
    END IF;

    -- Validate product existence, active flag, and fallback catalog unit_price.
    SELECT MAX(unit_price), MAX(is_active)
    INTO v_product_unit_price, v_product_active
    FROM Products
    WHERE product_id = p_product_id;

    IF v_product_active IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Product does not exist.';
    END IF;

    IF v_product_active = FALSE THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Product is inactive and cannot be deducted.';
    END IF;

    -- Start atomic transaction for row locking, batch deduction, and audit logging.
    SET v_in_transaction = TRUE;
    START TRANSACTION;

    BEGIN
        DECLARE v_done                BOOLEAN DEFAULT FALSE;
        DECLARE v_batch_id            INT;
        DECLARE v_batch_remaining     INT;
        DECLARE v_batch_selling_price DECIMAL(10,2);
        DECLARE v_qty_remaining       INT;
        DECLARE v_deduct_now          INT;
        DECLARE v_new_remaining       INT;
        DECLARE v_txn_unit_price      DECIMAL(10,2);
        DECLARE v_matched_batches     INT DEFAULT 0;

        -- Lock eligible non-expired, non-depleted batches in FEFO order using idx_batches_fefo.
        -- expiration_date >= CURDATE() guarantees expired stock is never sold even before
        -- the daily batch status evaluation job runs.
        DECLARE cur_fefo_batches CURSOR FOR
            SELECT
                batch_id,
                remaining_quantity,
                current_selling_price
            FROM Inventory_Batches
            WHERE product_id = p_product_id
              AND batch_status IN ('Active', 'Marked Down', 'Near Expiry')
              AND expiration_date >= CURDATE()
              AND remaining_quantity > 0
            ORDER BY expiration_date ASC, batch_id ASC
            FOR UPDATE;

        DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = TRUE;

        SET v_qty_remaining = p_quantity;

        OPEN cur_fefo_batches;

        fefo_loop: LOOP
            FETCH cur_fefo_batches INTO v_batch_id, v_batch_remaining, v_batch_selling_price;

            IF v_done OR v_qty_remaining <= 0 THEN
                LEAVE fefo_loop;
            END IF;

            SET v_matched_batches = v_matched_batches + 1;
            SET v_deduct_now = LEAST(v_batch_remaining, v_qty_remaining);
            SET v_new_remaining = v_batch_remaining - v_deduct_now;

            -- Price POS sales from batch markdown price if set, else catalog unit_price.
            -- Non-POS outflows ('Internal Transfer', 'Adjustment') keep unit_price NULL.
            IF v_deduction_type = 'Point of Sale' THEN
                SET v_txn_unit_price = COALESCE(v_batch_selling_price, v_product_unit_price);
            ELSE
                SET v_txn_unit_price = NULL;
            END IF;

            -- Only update status_updated_at when batch_status transitions to 'Depleted'.
            IF v_new_remaining = 0 THEN
                UPDATE Inventory_Batches
                SET remaining_quantity = 0,
                    batch_status = 'Depleted',
                    status_updated_at = CURRENT_TIMESTAMP
                WHERE batch_id = v_batch_id;
            ELSE
                UPDATE Inventory_Batches
                SET remaining_quantity = v_new_remaining
                WHERE batch_id = v_batch_id;
            END IF;

            -- Append immutable audit trail entry for this batch deduction.
            INSERT INTO Stock_Deduction_Transactions (
                batch_id,
                processed_by,
                sale_reference,
                quantity_deducted,
                unit_price,
                deduction_type
            ) VALUES (
                v_batch_id,
                p_processed_by,
                v_sale_reference,
                v_deduct_now,
                v_txn_unit_price,
                v_deduction_type
            );

            SET v_qty_remaining = v_qty_remaining - v_deduct_now;
        END LOOP fefo_loop;

        CLOSE cur_fefo_batches;

        -- Reject with rollback if no usable batch existed or stock was insufficient.
        IF v_matched_batches = 0 THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'No usable non-expired stock batches available for this product.';
        END IF;

        IF v_qty_remaining > 0 THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Insufficient usable stock available across non-expired batches.';
        END IF;
    END;

    COMMIT;
    SET v_in_transaction = FALSE;
END //


-- =============================================================================
-- 2. sp_evaluate_batch_statuses
--    Idempotent daily evaluation routine (intended for scheduled MySQL Events
--    and manual manager runs):
--      a) Ensures zero-remaining batches are marked 'Depleted'.
--      b) Marks expired non-depleted batches as 'Expired'.
--      c) Evaluates active Alert_Configurations rules (lower priority wins;
--         product overrides beat category rules on ties) to apply 'Marked Down'
--         pricing or 'Near Expiry' status cleanly without compounding discounts.
-- =============================================================================
CREATE PROCEDURE sp_evaluate_batch_statuses()
SQL SECURITY DEFINER
BEGIN
    DECLARE v_in_transaction BOOLEAN DEFAULT FALSE;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        IF v_in_transaction THEN
            ROLLBACK;
        END IF;
        RESIGNAL;
    END;

    SET v_in_transaction = TRUE;
    START TRANSACTION;

    -- Step 1: Reconcile any zero-remaining batches not yet marked 'Depleted'.
    -- Key-predicated WHERE batch_id > 0 ensures SQL_SAFE_UPDATES = 1 compatibility.
    UPDATE Inventory_Batches
    SET batch_status = 'Depleted',
        status_updated_at = CURRENT_TIMESTAMP
    WHERE batch_id > 0
      AND remaining_quantity = 0
      AND batch_status <> 'Depleted';

    -- Step 2: Mark past-expiry, non-depleted batches as 'Expired'.
    UPDATE Inventory_Batches
    SET batch_status = 'Expired',
        status_updated_at = CURRENT_TIMESTAMP
    WHERE batch_id > 0
      AND remaining_quantity > 0
      AND expiration_date < CURDATE()
      AND batch_status <> 'Expired';

    -- Step 3: Evaluate active alert rules for usable non-expired stock.
    -- Using a cursor over the materialized window-function ranking avoids MySQL
    -- Error 1093 (updating and selecting from the same table in one UPDATE) and
    -- avoids temporary DDL inside transactions (GTID safe).
    BEGIN
        DECLARE v_done                 BOOLEAN DEFAULT FALSE;
        DECLARE v_batch_id             INT;
        DECLARE v_current_status       VARCHAR(20);
        DECLARE v_current_price        DECIMAL(10,2);
        DECLARE v_target_status        VARCHAR(20);
        DECLARE v_target_selling_price DECIMAL(10,2);

        DECLARE cur_alert_targets CURSOR FOR
            SELECT
                ranked.batch_id,
                ranked.current_status,
                ranked.current_selling_price,
                ranked.target_status,
                ranked.target_selling_price
            FROM (
                SELECT
                    b.batch_id,
                    b.batch_status AS current_status,
                    b.current_selling_price,
                    CASE ac.action_type
                        WHEN 'Apply Markdown' THEN 'Marked Down'
                        ELSE 'Near Expiry'
                    END AS target_status,
                    CASE ac.action_type
                        WHEN 'Apply Markdown' THEN ROUND(p.unit_price * (1 - (ac.discount_percentage / 100)), 2)
                        ELSE b.current_selling_price
                    END AS target_selling_price,
                    ROW_NUMBER() OVER (
                        PARTITION BY b.batch_id
                        ORDER BY
                            ac.priority ASC,
                            CASE WHEN ac.product_id IS NOT NULL THEN 0 ELSE 1 END ASC,
                            ac.warning_days_before_expiry ASC,
                            ac.rule_id ASC
                    ) AS rule_rank
                FROM Inventory_Batches b
                JOIN Products p
                  ON p.product_id = b.product_id
                JOIN Alert_Configurations ac
                  ON ac.is_active = TRUE
                 AND (ac.product_id = b.product_id OR ac.category_id = p.category_id)
                 AND DATEDIFF(b.expiration_date, CURDATE()) <= ac.warning_days_before_expiry
                WHERE b.remaining_quantity > 0
                  AND b.expiration_date >= CURDATE()
                  AND b.batch_status NOT IN ('Expired', 'Depleted')
            ) AS ranked
            WHERE ranked.rule_rank = 1;

        DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = TRUE;

        OPEN cur_alert_targets;

        alert_loop: LOOP
            FETCH cur_alert_targets
            INTO v_batch_id, v_current_status, v_current_price, v_target_status, v_target_selling_price;

            IF v_done THEN
                LEAVE alert_loop;
            END IF;

            -- Idempotency check: only write when status or selling price actually changed.
            IF v_current_status <> v_target_status
               OR NOT (v_current_price <=> v_target_selling_price) THEN

                UPDATE Inventory_Batches
                SET status_updated_at = CASE
                        WHEN v_current_status <> v_target_status THEN CURRENT_TIMESTAMP
                        ELSE status_updated_at
                    END,
                    batch_status = v_target_status,
                    current_selling_price = v_target_selling_price
                WHERE batch_id = v_batch_id;
            END IF;
        END LOOP alert_loop;

        CLOSE cur_alert_targets;
    END;

    COMMIT;
    SET v_in_transaction = FALSE;
END //

DELIMITER ;
