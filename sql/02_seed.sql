-- Owner: Janeah | Purpose: Add the project's seed data.
-- Deterministic, relative-date synthetic dataset aligned with sql/01_schema.sql
-- for FEFO stock rotation, expiry maintenance, rolling burn-rate window functions
-- (v_batch_expiry_risk), monthly spoilage-vs-demand rollups, and concurrency tests.

USE freshtrack;

-- =============================================================================
-- 1. Users (6 accounts covering all 4 RBAC roles)
-- Placeholder bcrypt hashes represent non-production demo passwords.
-- =============================================================================
INSERT INTO Users (user_id, username, password_hash, full_name, role_name, is_active, created_at) VALUES
    (1, 'pos_terminal_01', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'POS Terminal 01', 'pos_service',        TRUE, NOW() - INTERVAL 120 DAY),
    (2, 'pos_terminal_02', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'POS Terminal 02', 'pos_service',        TRUE, NOW() - INTERVAL 120 DAY),
    (3, 'clerk_maria',     '$2y$10$TKh8H1.PfQx37YgCzwiKb.KjNyWgaHb9cbcoQgdIVFlYg7B77UdFm', 'Maria Santos',    'inventory_clerk',    TRUE, NOW() - INTERVAL 115 DAY),
    (4, 'clerk_carlo',     '$2y$10$TKh8H1.PfQx37YgCzwiKb.KjNyWgaHb9cbcoQgdIVFlYg7B77UdFm', 'Carlo Reyes',     'inventory_clerk',    TRUE, NOW() - INTERVAL 110 DAY),
    (5, 'mgr_elena',       '$2y$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy', 'Elena Mendoza',   'warehouse_manager',  TRUE, NOW() - INTERVAL 120 DAY),
    (6, 'auditor_david',   '$2y$10$e0MYzXyjpJS7Pd0RVvHwHe6xP5B1A7B6k5R9nF5w8H2tK7M6aP1G2', 'David Cruz',      'compliance_auditor', TRUE, NOW() - INTERVAL 100 DAY);

-- =============================================================================
-- 2. Categories (6 perishable supermarket categories)
-- =============================================================================
INSERT INTO Categories (category_id, category_name) VALUES
    (1, 'Dairy & Eggs'),
    (2, 'Bakery & Pastry'),
    (3, 'Fresh Produce'),
    (4, 'Meat & Poultry'),
    (5, 'Ready-to-Eat Deli'),
    (6, 'Beverages & Chilled Juices');

-- =============================================================================
-- 3. Products (20 perishable items across all 6 categories)
-- =============================================================================
INSERT INTO Products (product_id, category_id, sku, product_name, unit_of_measure, unit_price, min_threshold, is_active, created_at) VALUES
    -- Dairy & Eggs
    (1,  1, 'DAIRY-MLK-1L',  'Fresh Whole Milk 1L',            'bottle',    95.00,  30, TRUE, NOW() - INTERVAL 100 DAY),
    (2,  1, 'DAIRY-YOG-500', 'Greek Yogurt Plain 500g',        'tub',       165.00, 20, TRUE, NOW() - INTERVAL 100 DAY),
    (3,  1, 'DAIRY-EGG-12',  'Free-Range Eggs 12ct',           'carton',    145.00, 25, TRUE, NOW() - INTERVAL 100 DAY),
    (4,  1, 'DAIRY-CHS-250', 'Sharp Cheddar Block 250g',       'pack',      210.00, 15, TRUE, NOW() - INTERVAL 100 DAY),
    -- Bakery & Pastry
    (5,  2, 'BAK-SRD-01',    'Artisan Sourdough Loaf',         'loaf',      135.00, 15, TRUE, NOW() - INTERVAL 100 DAY),
    (6,  2, 'BAK-WHT-01',    'Whole Wheat Sandwich Bread',     'loaf',      88.00,  25, TRUE, NOW() - INTERVAL 100 DAY),
    (7,  2, 'BAK-CRS-04',    'Butter Croissants 4-Pack',       'pack',      160.00, 12, TRUE, NOW() - INTERVAL 100 DAY),
    -- Fresh Produce
    (8,  3, 'PRD-SPN-250',   'Organic Baby Spinach 250g',      'bag',       110.00, 20, TRUE, NOW() - INTERVAL 100 DAY),
    (9,  3, 'PRD-STR-300',   'Fresh Strawberries 300g',        'clamshell', 195.00, 15, TRUE, NOW() - INTERVAL 100 DAY),
    (10, 3, 'PRD-AVO-01',    'Hass Avocados',                  'piece',     75.00,  30, TRUE, NOW() - INTERVAL 100 DAY),
    (11, 3, 'PRD-TOM-500',   'Cherry Tomatoes 500g',           'pack',      125.00, 20, TRUE, NOW() - INTERVAL 100 DAY),
    -- Meat & Poultry
    (12, 4, 'MEAT-CHK-1KG',  'Chicken Breast Fillet 1kg',      'pack',      290.00, 20, TRUE, NOW() - INTERVAL 100 DAY),
    (13, 4, 'MEAT-GRD-500',  'Lean Ground Beef 500g',          'pack',      245.00, 18, TRUE, NOW() - INTERVAL 100 DAY),
    (14, 4, 'MEAT-PRK-1KG',  'Pork Loin Chops 1kg',            'pack',      310.00, 15, TRUE, NOW() - INTERVAL 100 DAY),
    (15, 4, 'MEAT-SLM-400',  'Atlantic Salmon Fillet 400g',    'pack',      420.00, 10, TRUE, NOW() - INTERVAL 100 DAY),
    -- Ready-to-Eat Deli
    (16, 5, 'DELI-SLD-01',   'Caesar Chicken Salad Bowl',      'bowl',      185.00, 12, TRUE, NOW() - INTERVAL 100 DAY),
    (17, 5, 'DELI-SND-01',   'Turkey Club Sandwich',           'pack',      140.00, 15, TRUE, NOW() - INTERVAL 100 DAY),
    (18, 5, 'DELI-BTO-01',   'Teriyaki Chicken Bento',         'box',       195.00, 15, TRUE, NOW() - INTERVAL 100 DAY),
    -- Beverages & Chilled Juices
    (19, 6, 'BEV-OJ-1L',     'Cold-Pressed Orange Juice 1L',   'bottle',    155.00, 20, TRUE, NOW() - INTERVAL 100 DAY),
    (20, 6, 'BEV-ALM-1L',    'Unsweetened Almond Milk 1L',     'carton',    175.00, 18, TRUE, NOW() - INTERVAL 100 DAY);

-- =============================================================================
-- 4. Inventory_Batches (84 batches across 5 waves)
-- remaining_quantity starts equal to initial_quantity and is reconciled after
-- deductions and disposals/donations are inserted below.
-- Allowed batch_status: 'Active', 'Marked Down', 'Near Expiry', 'Expired', 'Depleted'
-- =============================================================================

-- Wave A (batch_id 1..20): Historical closed batches (all Depleted after sales + disposals/donations)
INSERT INTO Inventory_Batches (
    batch_id, product_id, supplier_name, batch_number,
    manufacturing_date, expiration_date, initial_quantity, remaining_quantity,
    unit_cost, current_selling_price, batch_status, status_updated_at, received_at
)
SELECT
    p.product_id AS batch_id,
    p.product_id,
    CASE p.category_id
        WHEN 1 THEN 'MeadowGold Dairy Farms'
        WHEN 2 THEN 'Golden Crust Artisan Bakery'
        WHEN 3 THEN 'Highland Fresh Growers'
        WHEN 4 THEN 'PrimeCut Meats Supply'
        WHEN 5 THEN 'FreshPrep Central Kitchen'
        ELSE 'SunPress Beverage Co.'
    END AS supplier_name,
    CONCAT('BCH-A-', LPAD(p.product_id, 3, '0')) AS batch_number,
    CASE
        WHEN p.product_id <= 10 THEN CURDATE() - INTERVAL 85 DAY
        WHEN p.product_id <= 15 THEN CURDATE() - INTERVAL 76 DAY
        ELSE CURDATE() - INTERVAL 62 DAY
    END AS manufacturing_date,
    CASE
        WHEN p.product_id <= 10 THEN CURDATE() - INTERVAL 45 DAY
        WHEN p.product_id <= 15 THEN CURDATE() - INTERVAL 42 DAY
        ELSE CURDATE() - INTERVAL 28 DAY
    END AS expiration_date,
    CASE
        WHEN p.product_id <= 10 THEN 150
        WHEN p.product_id <= 15 THEN 140
        ELSE 130
    END AS initial_quantity,
    CASE
        WHEN p.product_id <= 10 THEN 150
        WHEN p.product_id <= 15 THEN 140
        ELSE 130
    END AS remaining_quantity,
    ROUND(p.unit_price * 0.62, 2) AS unit_cost,
    p.unit_price AS current_selling_price,
    'Depleted' AS batch_status,
    CASE
        WHEN p.product_id <= 10 THEN NOW() - INTERVAL 51 DAY
        WHEN p.product_id <= 15 THEN NOW() - INTERVAL 40 DAY
        ELSE NOW() - INTERVAL 30 DAY
    END AS status_updated_at,
    CASE
        WHEN p.product_id <= 10 THEN NOW() - INTERVAL 80 DAY
        WHEN p.product_id <= 15 THEN NOW() - INTERVAL 72 DAY
        ELSE NOW() - INTERVAL 58 DAY
    END AS received_at
FROM Products p
ORDER BY p.product_id;

-- Wave B (batch_id 21..40): Near-expiry & expired batches covering Expired,
-- Near Expiry, Marked Down, and short-shelf-life Active states.
INSERT INTO Inventory_Batches (
    batch_id, product_id, supplier_name, batch_number,
    manufacturing_date, expiration_date, initial_quantity, remaining_quantity,
    unit_cost, current_selling_price, batch_status, status_updated_at, received_at
)
SELECT
    20 + p.product_id AS batch_id,
    p.product_id,
    CASE p.category_id
        WHEN 1 THEN 'MeadowGold Dairy Farms'
        WHEN 2 THEN 'Golden Crust Artisan Bakery'
        WHEN 3 THEN 'Highland Fresh Growers'
        WHEN 4 THEN 'PrimeCut Meats Supply'
        WHEN 5 THEN 'FreshPrep Central Kitchen'
        ELSE 'SunPress Beverage Co.'
    END AS supplier_name,
    CONCAT('BCH-B-', LPAD(p.product_id, 3, '0')) AS batch_number,
    CASE
        WHEN p.product_id BETWEEN 1 AND 4   THEN CURDATE() - INTERVAL 24 DAY
        WHEN p.product_id BETWEEN 5 AND 8   THEN CURDATE() - INTERVAL 18 DAY
        WHEN p.product_id BETWEEN 9 AND 14  THEN CURDATE() - INTERVAL 18 DAY
        ELSE CURDATE() - INTERVAL 16 DAY
    END AS manufacturing_date,
    CASE
        WHEN p.product_id BETWEEN 1 AND 4   THEN CURDATE() - INTERVAL p.product_id DAY
        WHEN p.product_id BETWEEN 5 AND 8   THEN CURDATE() + INTERVAL (1 + ((p.product_id - 5) % 2)) DAY
        WHEN p.product_id BETWEEN 9 AND 14  THEN CURDATE() + INTERVAL (3 + ((p.product_id - 9) % 3)) DAY
        ELSE CURDATE() + INTERVAL (5 + ((p.product_id - 15) % 4)) DAY
    END AS expiration_date,
    120 AS initial_quantity,
    120 AS remaining_quantity,
    ROUND(p.unit_price * 0.64, 2) AS unit_cost,
    CASE
        WHEN p.product_id = 9               THEN ROUND(p.unit_price * 0.60, 2) -- 40% product override markdown
        WHEN p.product_id BETWEEN 10 AND 14 THEN ROUND(p.unit_price * 0.75, 2) -- 25% markdown
        ELSE p.unit_price
    END AS current_selling_price,
    CASE
        WHEN p.product_id BETWEEN 1 AND 4   THEN 'Expired'
        WHEN p.product_id BETWEEN 5 AND 8   THEN 'Near Expiry'
        WHEN p.product_id BETWEEN 9 AND 14  THEN 'Marked Down'
        ELSE 'Active'
    END AS batch_status,
    NOW() - INTERVAL 1 DAY AS status_updated_at,
    CASE
        WHEN p.product_id BETWEEN 1 AND 4   THEN NOW() - INTERVAL 20 DAY
        WHEN p.product_id BETWEEN 5 AND 14  THEN NOW() - INTERVAL 14 DAY
        ELSE NOW() - INTERVAL 13 DAY
    END AS received_at
FROM Products p
ORDER BY p.product_id;

-- Wave C (batch_id 41..60): Active mid-shelf-life batches (12-24 days to expiry)
INSERT INTO Inventory_Batches (
    batch_id, product_id, supplier_name, batch_number,
    manufacturing_date, expiration_date, initial_quantity, remaining_quantity,
    unit_cost, current_selling_price, batch_status, status_updated_at, received_at
)
SELECT
    40 + p.product_id AS batch_id,
    p.product_id,
    CASE p.category_id
        WHEN 1 THEN 'ValleyFresh Creamery'
        WHEN 2 THEN 'Sunrise Bakehouse'
        WHEN 3 THEN 'Metro Green Organics'
        WHEN 4 THEN 'Pacific Cold Chain Meats'
        WHEN 5 THEN 'FreshPrep Central Kitchen'
        ELSE 'Orchard Cold-Press Co.'
    END AS supplier_name,
    CONCAT('BCH-C-', LPAD(p.product_id, 3, '0')) AS batch_number,
    CURDATE() - INTERVAL 12 DAY AS manufacturing_date,
    CURDATE() + INTERVAL (12 + ((p.product_id - 1) % 13)) DAY AS expiration_date,
    160 AS initial_quantity,
    160 AS remaining_quantity,
    ROUND(p.unit_price * 0.63, 2) AS unit_cost,
    p.unit_price AS current_selling_price,
    'Active' AS batch_status,
    NOW() - INTERVAL 10 DAY AS status_updated_at,
    NOW() - INTERVAL 10 DAY AS received_at
FROM Products p
ORDER BY p.product_id;

-- Wave D (batch_id 61..80): Freshly arrived active batches (25-45 days to expiry)
INSERT INTO Inventory_Batches (
    batch_id, product_id, supplier_name, batch_number,
    manufacturing_date, expiration_date, initial_quantity, remaining_quantity,
    unit_cost, current_selling_price, batch_status, status_updated_at, received_at
)
SELECT
    60 + p.product_id AS batch_id,
    p.product_id,
    CASE p.category_id
        WHEN 1 THEN 'MeadowGold Dairy Farms'
        WHEN 2 THEN 'Golden Crust Artisan Bakery'
        WHEN 3 THEN 'Highland Fresh Growers'
        WHEN 4 THEN 'PrimeCut Meats Supply'
        WHEN 5 THEN 'FreshPrep Central Kitchen'
        ELSE 'SunPress Beverage Co.'
    END AS supplier_name,
    CONCAT('BCH-D-', LPAD(p.product_id, 3, '0')) AS batch_number,
    CURDATE() - INTERVAL 4 DAY AS manufacturing_date,
    CURDATE() + INTERVAL (25 + ((p.product_id - 1) % 21)) DAY AS expiration_date,
    180 AS initial_quantity,
    180 AS remaining_quantity,
    ROUND(p.unit_price * 0.61, 2) AS unit_cost,
    p.unit_price AS current_selling_price,
    'Active' AS batch_status,
    NOW() - INTERVAL 2 DAY AS status_updated_at,
    NOW() - INTERVAL 2 DAY AS received_at
FROM Products p
ORDER BY p.product_id;

-- Wave E (batch_id 81..84): High-stock Active batches dedicated for concurrent
-- POS deduction / SELECT ... FOR UPDATE stress tests (test_concurrency.py).
INSERT INTO Inventory_Batches (
    batch_id, product_id, supplier_name, batch_number,
    manufacturing_date, expiration_date, initial_quantity, remaining_quantity,
    unit_cost, current_selling_price, batch_status, status_updated_at, received_at
) VALUES
    (81, 1,  'MeadowGold Dairy Farms',      'BCH-CONC-001', CURDATE() - INTERVAL 3 DAY, CURDATE() + INTERVAL 16 DAY, 500, 500, 58.00,  95.00,  'Active', NOW() - INTERVAL 1 DAY, NOW() - INTERVAL 1 DAY),
    (82, 6,  'Golden Crust Artisan Bakery', 'BCH-CONC-006', CURDATE() - INTERVAL 3 DAY, CURDATE() + INTERVAL 18 DAY, 500, 500, 54.00,  88.00,  'Active', NOW() - INTERVAL 1 DAY, NOW() - INTERVAL 1 DAY),
    (83, 12, 'PrimeCut Meats Supply',       'BCH-CONC-012', CURDATE() - INTERVAL 3 DAY, CURDATE() + INTERVAL 20 DAY, 500, 500, 180.00, 290.00, 'Active', NOW() - INTERVAL 1 DAY, NOW() - INTERVAL 1 DAY),
    (84, 19, 'SunPress Beverage Co.',       'BCH-CONC-019', CURDATE() - INTERVAL 3 DAY, CURDATE() + INTERVAL 22 DAY, 500, 500, 96.00,  155.00, 'Active', NOW() - INTERVAL 1 DAY, NOW() - INTERVAL 1 DAY);

-- =============================================================================
-- 5. Alert_Configurations (12 category-level rules + 4 product-level overrides)
-- Allowed action_type: 'Flag Alert', 'Apply Markdown', 'Stage for Donation'
-- Lower priority number = higher precedence (default 100).
-- =============================================================================
INSERT INTO Alert_Configurations (
    rule_id, product_id, category_id, warning_days_before_expiry,
    action_type, discount_percentage, priority, is_active, created_at
) VALUES
    -- Category-level rules (product_id IS NULL, category_id IS NOT NULL)
    (1,  NULL, 1, 5, 'Apply Markdown',     25.00,  50, TRUE, NOW() - INTERVAL 95 DAY),
    (2,  NULL, 1, 2, 'Stage for Donation', NULL,   20, TRUE, NOW() - INTERVAL 95 DAY),
    (3,  NULL, 2, 3, 'Apply Markdown',     30.00,  50, TRUE, NOW() - INTERVAL 95 DAY),
    (4,  NULL, 2, 1, 'Stage for Donation', NULL,   20, TRUE, NOW() - INTERVAL 95 DAY),
    (5,  NULL, 3, 4, 'Apply Markdown',     25.00,  50, TRUE, NOW() - INTERVAL 95 DAY),
    (6,  NULL, 3, 1, 'Stage for Donation', NULL,   20, TRUE, NOW() - INTERVAL 95 DAY),
    (7,  NULL, 4, 4, 'Apply Markdown',     20.00,  50, TRUE, NOW() - INTERVAL 95 DAY),
    (8,  NULL, 4, 1, 'Flag Alert',         NULL,   20, TRUE, NOW() - INTERVAL 95 DAY),
    (9,  NULL, 5, 2, 'Apply Markdown',     30.00,  50, TRUE, NOW() - INTERVAL 95 DAY),
    (10, NULL, 5, 1, 'Flag Alert',         NULL,   20, TRUE, NOW() - INTERVAL 95 DAY),
    (11, NULL, 6, 7, 'Flag Alert',         NULL,  100, TRUE, NOW() - INTERVAL 95 DAY),
    (12, NULL, 6, 4, 'Apply Markdown',     20.00,  50, TRUE, NOW() - INTERVAL 95 DAY),
    -- Product-level override rules (product_id IS NOT NULL, category_id IS NULL)
    (13, 1,  NULL, 4, 'Apply Markdown',     35.00, 10, TRUE, NOW() - INTERVAL 90 DAY),
    (14, 9,  NULL, 3, 'Apply Markdown',     40.00, 10, TRUE, NOW() - INTERVAL 90 DAY),
    (15, 15, NULL, 3, 'Apply Markdown',     30.00, 10, TRUE, NOW() - INTERVAL 90 DAY),
    (16, 16, NULL, 1, 'Stage for Donation', NULL,  10, TRUE, NOW() - INTERVAL 90 DAY);

-- =============================================================================
-- 6. Stock_Deduction_Transactions (866 historical & recent rows across 75 days)
-- Allowed deduction_type: 'Point of Sale', 'Internal Transfer', 'Adjustment'
-- Every 'Point of Sale' row sets both sale_reference and unit_price (NOT NULL).
-- =============================================================================

-- 6a. Wave A batches (1..10): 25 days x 6 units/day = 150 units each (250 rows)
INSERT INTO Stock_Deduction_Transactions (
    batch_id, processed_by, sale_reference, quantity_deducted,
    unit_price, deduction_type, is_voided, transaction_timestamp
)
WITH RECURSIVE seq(n) AS (
    SELECT 0
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 24
)
SELECT
    b.batch_id,
    CASE WHEN (b.batch_id + seq.n) % 2 = 0 THEN 1 ELSE 2 END AS processed_by,
    CONCAT('POS-A', LPAD(b.batch_id, 2, '0'), '-', LPAD(seq.n + 1, 3, '0')) AS sale_reference,
    6 AS quantity_deducted,
    b.current_selling_price AS unit_price,
    CASE WHEN seq.n % 9 = 0 THEN 'Internal Transfer' ELSE 'Point of Sale' END AS deduction_type,
    FALSE AS is_voided,
    NOW() - INTERVAL (75 - seq.n) DAY - INTERVAL ((b.batch_id * 17 + seq.n * 11) % 360) MINUTE AS transaction_timestamp
FROM Inventory_Batches b
JOIN seq
WHERE b.batch_id BETWEEN 1 AND 10
ORDER BY b.batch_id, seq.n;

-- 6b. Wave A batches (11..15): 22 days x 5 units/day = 110 units each (110 rows)
INSERT INTO Stock_Deduction_Transactions (
    batch_id, processed_by, sale_reference, quantity_deducted,
    unit_price, deduction_type, is_voided, transaction_timestamp
)
WITH RECURSIVE seq(n) AS (
    SELECT 0
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 21
)
SELECT
    b.batch_id,
    CASE WHEN (b.batch_id + seq.n) % 2 = 0 THEN 1 ELSE 2 END AS processed_by,
    CONCAT('POS-A', LPAD(b.batch_id, 2, '0'), '-', LPAD(seq.n + 1, 3, '0')) AS sale_reference,
    5 AS quantity_deducted,
    b.current_selling_price AS unit_price,
    'Point of Sale' AS deduction_type,
    FALSE AS is_voided,
    NOW() - INTERVAL (68 - seq.n) DAY - INTERVAL ((b.batch_id * 13 + seq.n * 19) % 360) MINUTE AS transaction_timestamp
FROM Inventory_Batches b
JOIN seq
WHERE b.batch_id BETWEEN 11 AND 15
ORDER BY b.batch_id, seq.n;

-- 6c. Wave A batches (16..20): 20 days x 5 units/day = 100 units each (100 rows)
INSERT INTO Stock_Deduction_Transactions (
    batch_id, processed_by, sale_reference, quantity_deducted,
    unit_price, deduction_type, is_voided, transaction_timestamp
)
WITH RECURSIVE seq(n) AS (
    SELECT 0
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 19
)
SELECT
    b.batch_id,
    CASE WHEN (b.batch_id + seq.n) % 2 = 0 THEN 1 ELSE 2 END AS processed_by,
    CONCAT('POS-A', LPAD(b.batch_id, 2, '0'), '-', LPAD(seq.n + 1, 3, '0')) AS sale_reference,
    5 AS quantity_deducted,
    b.current_selling_price AS unit_price,
    CASE WHEN seq.n % 10 = 0 THEN 'Internal Transfer' ELSE 'Point of Sale' END AS deduction_type,
    FALSE AS is_voided,
    NOW() - INTERVAL (55 - seq.n) DAY - INTERVAL ((b.batch_id * 23 + seq.n * 7) % 360) MINUTE AS transaction_timestamp
FROM Inventory_Batches b
JOIN seq
WHERE b.batch_id BETWEEN 16 AND 20
ORDER BY b.batch_id, seq.n;

-- 6d. Wave B Expired batches (21..24): 12 days prior to expiry (48 rows)
INSERT INTO Stock_Deduction_Transactions (
    batch_id, processed_by, sale_reference, quantity_deducted,
    unit_price, deduction_type, is_voided, transaction_timestamp
)
WITH RECURSIVE seq(n) AS (
    SELECT 0
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 11
)
SELECT
    b.batch_id,
    CASE WHEN (b.batch_id + seq.n) % 2 = 0 THEN 1 ELSE 2 END AS processed_by,
    CONCAT('POS-B', LPAD(b.batch_id, 2, '0'), '-', LPAD(seq.n + 1, 3, '0')) AS sale_reference,
    4 + (b.batch_id % 3) AS quantity_deducted,
    b.current_selling_price AS unit_price,
    'Point of Sale' AS deduction_type,
    FALSE AS is_voided,
    NOW() - INTERVAL (16 - seq.n) DAY - INTERVAL ((b.batch_id * 11 + seq.n * 15) % 300) MINUTE AS transaction_timestamp
FROM Inventory_Batches b
JOIN seq
WHERE b.batch_id BETWEEN 21 AND 24
ORDER BY b.batch_id, seq.n;

-- 6e. Wave B Near Expiry, Marked Down, and short-shelf Active batches (25..40):
-- 10 recent daily transactions each with varied burn rates (160 rows)
INSERT INTO Stock_Deduction_Transactions (
    batch_id, processed_by, sale_reference, quantity_deducted,
    unit_price, deduction_type, is_voided, transaction_timestamp
)
WITH RECURSIVE seq(n) AS (
    SELECT 0
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 9
)
SELECT
    b.batch_id,
    CASE
        WHEN seq.n = 9 AND b.batch_id % 5 = 0 THEN 3
        WHEN (b.batch_id + seq.n) % 2 = 0 THEN 1
        ELSE 2
    END AS processed_by,
    CASE
        WHEN seq.n = 9 AND b.batch_id % 5 = 0 THEN NULL
        ELSE CONCAT('POS-B', LPAD(b.batch_id, 2, '0'), '-', LPAD(seq.n + 1, 3, '0'))
    END AS sale_reference,
    CASE
        WHEN b.batch_id BETWEEN 25 AND 28 THEN 4 + (b.batch_id % 3)
        WHEN b.batch_id BETWEEN 29 AND 34 THEN 4 + (b.batch_id % 4)
        ELSE 5 + (b.batch_id % 3)
    END AS quantity_deducted,
    CASE
        WHEN seq.n = 9 AND b.batch_id % 5 = 0 THEN NULL
        ELSE b.current_selling_price
    END AS unit_price,
    CASE
        WHEN seq.n = 9 AND b.batch_id % 5 = 0 THEN 'Adjustment'
        WHEN seq.n % 7 = 0 THEN 'Internal Transfer'
        ELSE 'Point of Sale'
    END AS deduction_type,
    FALSE AS is_voided,
    NOW() - INTERVAL (11 - seq.n) DAY - INTERVAL ((b.batch_id * 9 + seq.n * 21) % 300) MINUTE AS transaction_timestamp
FROM Inventory_Batches b
JOIN seq
WHERE b.batch_id BETWEEN 25 AND 40
ORDER BY b.batch_id, seq.n;

-- 6f. Wave C mid-shelf Active batches (41..60): 8 daily transactions each (160 rows)
INSERT INTO Stock_Deduction_Transactions (
    batch_id, processed_by, sale_reference, quantity_deducted,
    unit_price, deduction_type, is_voided, transaction_timestamp
)
WITH RECURSIVE seq(n) AS (
    SELECT 0
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 7
)
SELECT
    b.batch_id,
    CASE WHEN (b.batch_id + seq.n) % 2 = 0 THEN 1 ELSE 2 END AS processed_by,
    CONCAT('POS-C', LPAD(b.batch_id, 2, '0'), '-', LPAD(seq.n + 1, 3, '0')) AS sale_reference,
    3 + (b.batch_id % 4) AS quantity_deducted,
    b.current_selling_price AS unit_price,
    CASE WHEN seq.n = 7 AND b.batch_id % 4 = 0 THEN 'Internal Transfer' ELSE 'Point of Sale' END AS deduction_type,
    FALSE AS is_voided,
    NOW() - INTERVAL (8 - seq.n) DAY - INTERVAL ((b.batch_id * 7 + seq.n * 17) % 240) MINUTE AS transaction_timestamp
FROM Inventory_Batches b
JOIN seq
WHERE b.batch_id BETWEEN 41 AND 60
ORDER BY b.batch_id, seq.n;

-- 6g. Voided transactions (38 rows across Waves A, B, and C)
-- Included so burn-rate views and reconciliation queries properly filter is_voided = FALSE.
INSERT INTO Stock_Deduction_Transactions (
    batch_id, processed_by, sale_reference, quantity_deducted,
    unit_price, deduction_type, is_voided, transaction_timestamp
)
SELECT
    b.batch_id,
    CASE WHEN b.batch_id % 2 = 0 THEN 2 ELSE 1 END AS processed_by,
    CONCAT('VOID-', LPAD(b.batch_id, 3, '0')) AS sale_reference,
    3 + (b.batch_id % 4) AS quantity_deducted,
    b.current_selling_price AS unit_price,
    'Point of Sale' AS deduction_type,
    TRUE AS is_voided,
    CASE
        WHEN b.batch_id BETWEEN 1 AND 10  THEN NOW() - INTERVAL 60 DAY
        WHEN b.batch_id BETWEEN 11 AND 15 THEN NOW() - INTERVAL 52 DAY
        WHEN b.batch_id BETWEEN 16 AND 20 THEN NOW() - INTERVAL 42 DAY
        WHEN b.batch_id BETWEEN 25 AND 40 THEN NOW() - INTERVAL 5 DAY
        ELSE NOW() - INTERVAL 3 DAY
    END AS transaction_timestamp
FROM Inventory_Batches b
WHERE b.batch_id BETWEEN 1 AND 20
   OR (b.batch_id BETWEEN 25 AND 40 AND b.batch_id % 2 = 1)
   OR (b.batch_id BETWEEN 41 AND 60 AND b.batch_id % 2 = 0)
ORDER BY b.batch_id;

-- =============================================================================
-- 7. Disposal_And_Donations (26 rows spanning the last 3 months)
-- Allowed action_taken: 'Donated', 'Liquidated', 'Discarded'
-- recipient_name is required for 'Donated' and 'Liquidated', NULL for 'Discarded'.
-- =============================================================================
INSERT INTO Disposal_And_Donations (
    batch_id, logged_by_user_id, quantity_removed, action_taken,
    recipient_name, reason_notes, logged_at
) VALUES
    -- Historical Wave A discarded stock (batches 11..15: closes remaining 30 units each)
    (11, 3, 30, 'Discarded',  NULL, 'Batch passed expiration date during daily audit',             NOW() - INTERVAL 40 DAY),
    (12, 4, 30, 'Discarded',  NULL, 'Expired chilled poultry removed per food safety policy',      NOW() - INTERVAL 40 DAY),
    (13, 3, 30, 'Discarded',  NULL, 'Expired ground beef discarded after cold-storage inspection', NOW() - INTERVAL 39 DAY),
    (14, 5, 30, 'Discarded',  NULL, 'Expired pork loin batch logged and disposed',                 NOW() - INTERVAL 39 DAY),
    (15, 5, 30, 'Discarded',  NULL, 'Expired salmon fillets disposed per compliance protocol',     NOW() - INTERVAL 38 DAY),

    -- Historical Wave A donated & liquidated stock (batches 16..20: closes remaining 30 units each)
    (16, 3, 30, 'Donated',    'Metro Food Bank',             'Near-expiry salads cleared for same-day distribution',    NOW() - INTERVAL 30 DAY),
    (17, 4, 30, 'Donated',    'St. Jude Community Pantry',   'Safe near-expiry sandwiches donated 2 days before expiry', NOW() - INTERVAL 30 DAY),
    (18, 3, 30, 'Donated',    'Hope Kitchen Shelter',        'Ready-to-eat bento meals transferred to shelter kitchen', NOW() - INTERVAL 29 DAY),
    (19, 5, 30, 'Liquidated', 'BudgetMart Outlet Resellers', 'Chilled orange juice bulk-liquidated ahead of sell-by',   NOW() - INTERVAL 29 DAY),
    (20, 4, 30, 'Liquidated', 'Clearance Grocers Co-op',     'Unopened almond milk cartons liquidated prior to expiry', NOW() - INTERVAL 28 DAY),

    -- Recent Wave B partial discards (batches 21..24: damaged/spoiled units removed)
    (21, 3, 10, 'Discarded',  NULL, 'Swollen milk bottles removed prior to full batch clearance', NOW() - INTERVAL 3 DAY),
    (22, 4, 10, 'Discarded',  NULL, 'Damaged yogurt seals found during morning stock check',      NOW() - INTERVAL 2 DAY),
    (23, 3, 8,  'Discarded',  NULL, 'Cracked egg cartons pulled from shelf',                      NOW() - INTERVAL 2 DAY),
    (24, 5, 6,  'Discarded',  NULL, 'Packaging puncture detected on expired cheddar units',       NOW() - INTERVAL 1 DAY),

    -- Recent Wave B partial donations & liquidation (batches 25..28)
    (25, 3, 10, 'Donated',    'St. Jude Community Pantry',   'Early bakery donation pickup before expiry window',      NOW() - INTERVAL 2 DAY),
    (26, 4, 10, 'Donated',    'Hope Kitchen Shelter',        'Excess whole wheat loaves donated to community kitchen', NOW() - INTERVAL 2 DAY),
    (27, 5, 8,  'Liquidated', 'BudgetMart Outlet Resellers', 'Near-expiry croissant packs liquidated via outlet desk', NOW() - INTERVAL 1 DAY),
    (28, 3, 8,  'Donated',    'Barangay 14 Feeding Program', 'Fresh spinach bags donated 1 day ahead of expiry',       NOW() - INTERVAL 1 DAY),

    -- Current-month Wave C operational discards, donations & liquidation (batches 41..48)
    (41, 4, 5,  'Discarded',  NULL, 'Leaking milk bottles damaged during pallet unloading',       NOW() - INTERVAL 4 DAY),
    (42, 3, 4,  'Discarded',  NULL, 'Crushed yogurt tubs discarded from chilled display',         NOW() - INTERVAL 3 DAY),
    (43, 4, 6,  'Discarded',  NULL, 'Broken egg cartons logged as transit damage',                NOW() - INTERVAL 2 DAY),
    (44, 5, 4,  'Discarded',  NULL, 'Temperature excursion on single display tray of cheddar',    NOW() - INTERVAL 1 DAY),
    (45, 3, 6,  'Donated',    'St. Jude Community Pantry',   'Community bakery outreach pledge',        NOW() - INTERVAL 4 DAY),
    (46, 4, 8,  'Donated',    'Hope Kitchen Shelter',        'Weekly shelter bread donation',           NOW() - INTERVAL 3 DAY),
    (47, 5, 5,  'Liquidated', 'Clearance Grocers Co-op',     'Surplus croissant allocation liquidated', NOW() - INTERVAL 2 DAY),
    (48, 3, 6,  'Donated',    'Barangay 14 Feeding Program', 'Fresh produce nutrition drive donation',  NOW() - INTERVAL 1 DAY);

-- =============================================================================
-- 8. Reconcile Inventory_Batches.remaining_quantity
-- Ensures exact accounting consistency across all 84 batches:
--   remaining_quantity = initial_quantity - SUM(non-voided deductions) - SUM(disposals/donations)
-- Uses WHERE b.batch_id > 0 for compatibility with MySQL Workbench SQL_SAFE_UPDATES.
-- =============================================================================
UPDATE Inventory_Batches b
LEFT JOIN (
    SELECT batch_id, SUM(quantity_deducted) AS total_deducted
    FROM Stock_Deduction_Transactions
    WHERE is_voided = FALSE
    GROUP BY batch_id
) d ON d.batch_id = b.batch_id
LEFT JOIN (
    SELECT batch_id, SUM(quantity_removed) AS total_removed
    FROM Disposal_And_Donations
    GROUP BY batch_id
) w ON w.batch_id = b.batch_id
SET b.remaining_quantity = b.initial_quantity
    - COALESCE(d.total_deducted, 0)
    - COALESCE(w.total_removed, 0)
WHERE b.batch_id > 0;
