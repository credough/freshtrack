-- Owner: Janeah | Purpose: Define the FreshTrack database schema.
--
-- Frozen Schema Reference — Allowed String Values (enforced via CHECK constraints):
--   Users.role_name                             : 'inventory_clerk', 'warehouse_manager', 'compliance_auditor', 'pos_service'
--   Inventory_Batches.batch_status              : 'Active', 'Marked Down', 'Near Expiry', 'Expired', 'Depleted'
--   Stock_Deduction_Transactions.deduction_type : 'Point of Sale', 'Internal Transfer', 'Adjustment'
--   Alert_Configurations.action_type            : 'Flag Alert', 'Apply Markdown', 'Stage for Donation'
--   Disposal_And_Donations.action_taken         : 'Donated', 'Liquidated', 'Discarded'

USE freshtrack;

-- Drop in reverse dependency order so this file is also safely re-runnable standalone.
DROP TABLE IF EXISTS Disposal_And_Donations;
DROP TABLE IF EXISTS Alert_Configurations;
DROP TABLE IF EXISTS Stock_Deduction_Transactions;
DROP TABLE IF EXISTS Inventory_Batches;
DROP TABLE IF EXISTS Products;
DROP TABLE IF EXISTS Categories;
DROP TABLE IF EXISTS Users;

-- ---------------------------------------------------------------------
-- 1. Users
-- ---------------------------------------------------------------------
CREATE TABLE Users (
    user_id        INT AUTO_INCREMENT PRIMARY KEY,
    username       VARCHAR(50)  NOT NULL,
    password_hash  VARCHAR(255) NOT NULL,
    full_name      VARCHAR(150) NOT NULL,
    role_name      VARCHAR(30)  NOT NULL,
    is_active      BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_users_username UNIQUE (username),
    CONSTRAINT chk_users_role CHECK (role_name IN
        ('inventory_clerk','warehouse_manager','compliance_auditor','pos_service'))
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------
-- 2. Categories
-- ---------------------------------------------------------------------
CREATE TABLE Categories (
    category_id    INT AUTO_INCREMENT PRIMARY KEY,
    category_name  VARCHAR(100) NOT NULL,
    CONSTRAINT uq_categories_name UNIQUE (category_name)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------
-- 3. Products
-- ---------------------------------------------------------------------
CREATE TABLE Products (
    product_id       INT AUTO_INCREMENT PRIMARY KEY,
    category_id      INT           NOT NULL,
    sku              VARCHAR(50)   NOT NULL,
    product_name     VARCHAR(150)  NOT NULL,
    unit_of_measure  VARCHAR(20)   NOT NULL,
    unit_price       DECIMAL(10,2) NOT NULL,
    min_threshold    INT           NOT NULL DEFAULT 0,
    is_active        BOOLEAN       NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_products_sku UNIQUE (sku),
    CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES Categories(category_id),
    CONSTRAINT chk_products_price CHECK (unit_price >= 0),
    CONSTRAINT chk_products_threshold CHECK (min_threshold >= 0)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------
-- 4. Inventory_Batches
-- ---------------------------------------------------------------------
CREATE TABLE Inventory_Batches (
    batch_id               INT AUTO_INCREMENT PRIMARY KEY,
    product_id             INT           NOT NULL,
    supplier_name          VARCHAR(150)  NULL,
    batch_number           VARCHAR(50)   NOT NULL,
    manufacturing_date     DATE          NOT NULL,
    expiration_date        DATE          NOT NULL,
    initial_quantity       INT           NOT NULL,
    remaining_quantity     INT           NOT NULL,
    unit_cost              DECIMAL(10,2) NOT NULL,
    current_selling_price  DECIMAL(10,2) NULL,
    batch_status           VARCHAR(20)   NOT NULL DEFAULT 'Active',
    status_updated_at      TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    received_at            TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_batches_product FOREIGN KEY (product_id) REFERENCES Products(product_id),
    CONSTRAINT uq_batches_product_batchno UNIQUE (product_id, batch_number),
    CONSTRAINT chk_batches_dates CHECK (expiration_date > manufacturing_date),
    CONSTRAINT chk_batches_initial CHECK (initial_quantity > 0),
    CONSTRAINT chk_batches_remaining CHECK (remaining_quantity >= 0 AND remaining_quantity <= initial_quantity),
    CONSTRAINT chk_batches_cost CHECK (unit_cost >= 0),
    CONSTRAINT chk_batches_status CHECK (batch_status IN
        ('Active','Marked Down','Near Expiry','Expired','Depleted'))
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE INDEX idx_batches_fefo ON Inventory_Batches (product_id, expiration_date);

-- ---------------------------------------------------------------------
-- 5. Stock_Deduction_Transactions
-- ---------------------------------------------------------------------
CREATE TABLE Stock_Deduction_Transactions (
    transaction_id         BIGINT AUTO_INCREMENT PRIMARY KEY,
    batch_id               INT           NOT NULL,
    processed_by           INT           NOT NULL,
    sale_reference         VARCHAR(50)   NULL,
    quantity_deducted      INT           NOT NULL,
    unit_price             DECIMAL(10,2) NULL,
    deduction_type         VARCHAR(20)   NOT NULL,
    is_voided              BOOLEAN       NOT NULL DEFAULT FALSE,
    transaction_timestamp  TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_txn_batch FOREIGN KEY (batch_id)     REFERENCES Inventory_Batches(batch_id),
    CONSTRAINT fk_txn_user  FOREIGN KEY (processed_by) REFERENCES Users(user_id),
    CONSTRAINT chk_txn_qty CHECK (quantity_deducted > 0),
    CONSTRAINT chk_txn_price CHECK (unit_price IS NULL OR unit_price >= 0),
    CONSTRAINT chk_txn_type CHECK (deduction_type IN ('Point of Sale','Internal Transfer','Adjustment')),
    CONSTRAINT chk_txn_pos_required CHECK
        (deduction_type <> 'Point of Sale' OR (sale_reference IS NOT NULL AND unit_price IS NOT NULL))
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE INDEX idx_txn_batch_time ON Stock_Deduction_Transactions (batch_id, transaction_timestamp);

-- ---------------------------------------------------------------------
-- 6. Alert_Configurations
-- ---------------------------------------------------------------------
CREATE TABLE Alert_Configurations (
    rule_id                      INT AUTO_INCREMENT PRIMARY KEY,
    product_id                   INT          NULL,
    category_id                  INT          NULL,
    warning_days_before_expiry   INT          NOT NULL,
    action_type                  VARCHAR(20)  NOT NULL,
    discount_percentage          DECIMAL(5,2) NULL,
    priority                     INT          NOT NULL DEFAULT 100,
    is_active                    BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at                   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_alert_product  FOREIGN KEY (product_id)  REFERENCES Products(product_id),
    CONSTRAINT fk_alert_category FOREIGN KEY (category_id) REFERENCES Categories(category_id),
    CONSTRAINT chk_alert_days CHECK (warning_days_before_expiry > 0),
    CONSTRAINT chk_alert_action CHECK (action_type IN ('Flag Alert','Apply Markdown','Stage for Donation')),
    CONSTRAINT chk_alert_discount_range CHECK
        (discount_percentage IS NULL OR (discount_percentage > 0 AND discount_percentage <= 100)),
    CONSTRAINT chk_alert_discount_required CHECK
        (action_type <> 'Apply Markdown' OR discount_percentage IS NOT NULL),
    CONSTRAINT chk_alert_target CHECK
        ((product_id IS NOT NULL AND category_id IS NULL) OR (product_id IS NULL AND category_id IS NOT NULL))
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

-- ---------------------------------------------------------------------
-- 7. Disposal_And_Donations
-- ---------------------------------------------------------------------
CREATE TABLE Disposal_And_Donations (
    log_id             BIGINT AUTO_INCREMENT PRIMARY KEY,
    batch_id           INT          NOT NULL,
    logged_by_user_id  INT          NOT NULL,
    quantity_removed   INT          NOT NULL,
    action_taken       VARCHAR(15)  NOT NULL,
    recipient_name     VARCHAR(150) NULL,
    reason_notes       TEXT         NULL,
    logged_at          TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_disp_batch FOREIGN KEY (batch_id)          REFERENCES Inventory_Batches(batch_id),
    CONSTRAINT fk_disp_user  FOREIGN KEY (logged_by_user_id) REFERENCES Users(user_id),
    CONSTRAINT chk_disp_qty CHECK (quantity_removed > 0),
    CONSTRAINT chk_disp_action CHECK (action_taken IN ('Donated','Liquidated','Discarded')),
    CONSTRAINT chk_disp_recipient CHECK
        (action_taken = 'Discarded' OR recipient_name IS NOT NULL)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;
