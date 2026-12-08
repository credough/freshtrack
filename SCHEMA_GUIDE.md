# FreshTrack Schema & Seed Guide

> **Status:** Frozen after PR #2 (`sql/01_schema.sql`, `sql/02_seed.sql`)  
> **Owner:** Janeah  
> **Target Engine:** MySQL 8.0.16+ (verified on MySQL 8.0.45), InnoDB, `utf8mb4` / `utf8mb4_0900_ai_ci`

This guide documents the frozen FreshTrack schema (`sql/01_schema.sql`) and synthetic seed dataset (`sql/02_seed.sql`) so downstream teammates (**Tamayo**, **Francis Philip**, **Kezia**, and **Sofia**) can build stored procedures, views, RBAC grants, maintenance events, and concurrency/performance tests without guesswork.

---

## 1. Rebuild & Execution Notes

- Database creation (`DROP DATABASE` / `CREATE DATABASE freshtrack`) and `SET GLOBAL event_scheduler = ON;` remain in `sql/00_setup.sql` (Aaron).
- `sql/01_schema.sql` starts with `USE freshtrack;` and drops the 7 tables in reverse dependency order before recreating them, so it works both via `scripts/rebuild.sql` and standalone in MySQL Workbench.
- `sql/02_seed.sql` uses relative dates (`CURDATE()`, `NOW()` with `INTERVAL`) and a key-guarded reconciliation `UPDATE ... WHERE b.batch_id > 0` so it runs cleanly under both MySQL CLI and MySQL Workbench (`SQL_SAFE_UPDATES = 1`).
- **Rebuild command from repository root:**
  ```bash
  mysql -u root -p < scripts/rebuild.sql
  ```

---

## 2. Frozen Tables & Relationships (7 InnoDB Tables)

| # | Table | Primary Key | Foreign Keys | Unique Keys | Role |
| --- | --- | --- | --- | --- | --- |
| 1 | `Users` | `user_id` (`INT`) | — | `uq_users_username (username)` | Operators, auditors, POS accounts, RBAC mapping |
| 2 | `Categories` | `category_id` (`INT`) | — | `uq_categories_name (category_name)` | Product groups & category-level alert targets |
| 3 | `Products` | `product_id` (`INT`) | `fk_products_category` -> `Categories(category_id)` | `uq_products_sku (sku)` | Master product catalog |
| 4 | `Inventory_Batches` | `batch_id` (`INT`) | `fk_batches_product` -> `Products(product_id)` | `uq_batches_product_batchno (product_id, batch_number)` | Per-shipment stock, expiry dates, and status |
| 5 | `Stock_Deduction_Transactions` | `transaction_id` (`BIGINT`) | `fk_txn_batch` -> `Inventory_Batches(batch_id)`, `fk_txn_user` -> `Users(user_id)` | — | Append-only sales/outflow & concurrency log |
| 6 | `Alert_Configurations` | `rule_id` (`INT`) | `fk_alert_product` -> `Products(product_id)`, `fk_alert_category` -> `Categories(category_id)` | — | Product-override and category-level expiry rules |
| 7 | `Disposal_And_Donations` | `log_id` (`BIGINT`) | `fk_disp_batch` -> `Inventory_Batches(batch_id)`, `fk_disp_user` -> `Users(user_id)` | — | Non-retail outflow (disposal, donation, liquidation) |

---

## 3. Enforced `CHECK` String Values & Defaults

Use these **exact** values in stored procedures, views, PHP queries, and test scripts:

| Table.Column | Allowed Values | Default |
| --- | --- | --- |
| `Users.role_name` | `'inventory_clerk'`, `'warehouse_manager'`, `'compliance_auditor'`, `'pos_service'` | *(none)* |
| `Inventory_Batches.batch_status` | `'Active'`, `'Marked Down'`, `'Near Expiry'`, `'Expired'`, `'Depleted'` | `'Active'` |
| `Stock_Deduction_Transactions.deduction_type` | `'Point of Sale'`, `'Internal Transfer'`, `'Adjustment'` | *(none)* |
| `Alert_Configurations.action_type` | `'Flag Alert'`, `'Apply Markdown'`, `'Stage for Donation'` | *(none)* |
| `Disposal_And_Donations.action_taken` | `'Donated'`, `'Liquidated'`, `'Discarded'` | *(none)* |

---

## 4. Business-Rule Constraints to Respect

All `CHECK` constraints are actively enforced by MySQL 8.0 (invalid writes raise **Error 3819**):

- **`Products`**
  - `chk_products_price`: `unit_price >= 0`
  - `chk_products_threshold`: `min_threshold >= 0`
- **`Inventory_Batches`**
  - `uq_batches_product_batchno`: `(product_id, batch_number)` must be unique.
  - `chk_batches_dates`: `expiration_date > manufacturing_date` (strictly greater).
  - `chk_batches_initial`: `initial_quantity > 0`
  - `chk_batches_remaining`: `remaining_quantity >= 0 AND remaining_quantity <= initial_quantity`
  - `chk_batches_cost`: `unit_cost >= 0`
  - **`status_updated_at` note:** Uses `DEFAULT CURRENT_TIMESTAMP` (without `ON UPDATE CURRENT_TIMESTAMP`). Stored procedures should explicitly set `status_updated_at = CURRENT_TIMESTAMP` when transitioning `batch_status`, so normal POS quantity deductions do not overwrite it.
- **`Stock_Deduction_Transactions`**
  - `chk_txn_qty`: `quantity_deducted > 0`
  - `chk_txn_price`: `unit_price IS NULL OR unit_price >= 0`
  - `chk_txn_pos_required`: Whenever `deduction_type = 'Point of Sale'`, **both** `sale_reference` and `unit_price` must be `NOT NULL`.
- **`Alert_Configurations`**
  - `chk_alert_target`: Each rule must set **either** `product_id` **or** `category_id` (XOR — never both, never neither).
  - `chk_alert_days`: `warning_days_before_expiry > 0` (strictly positive).
  - `chk_alert_discount_range`: `discount_percentage IS NULL OR (discount_percentage > 0 AND discount_percentage <= 100)`
  - `chk_alert_discount_required`: Whenever `action_type = 'Apply Markdown'`, `discount_percentage` must be `NOT NULL`.
  - **`priority` note:** Defaults to `100` (lower number = higher precedence; e.g., product overrides use `10`, category donation/flag rules use `20`, category markdown rules use `50`, general warnings use `100`).
- **`Disposal_And_Donations`**
  - `chk_disp_qty`: `quantity_removed > 0`
  - `chk_disp_recipient`: Whenever `action_taken` is `'Donated'` or `'Liquidated'`, `recipient_name` must be `NOT NULL`. For `'Discarded'`, `recipient_name` may be `NULL`.

---

## 5. Explicit Secondary Indexes in `01_schema.sql`

- `idx_batches_fefo` on `Inventory_Batches (product_id, expiration_date)` — supports FEFO stock allocation and row-level locking (`SELECT ... FOR UPDATE`).
- `idx_txn_batch_time` on `Stock_Deduction_Transactions (batch_id, transaction_timestamp)` — supports rolling daily burn-rate window functions (`v_batch_expiry_risk`) and time-series queries.

*(Additional indexes are intentionally left out of `01_schema.sql` so Sofia's `docs/performance_report.md` can cleanly benchmark before/after indexing.)*

---

## 6. Synthetic Seed Reference (`sql/02_seed.sql`)

### Row Counts
| Table | Rows | Notes |
| --- | ---: | --- |
| `Users` | 6 | Covers all 4 RBAC roles |
| `Categories` | 6 | Dairy & Eggs, Bakery & Pastry, Fresh Produce, Meat & Poultry, Ready-to-Eat Deli, Beverages & Chilled Juices |
| `Products` | 20 | 2–4 products per category with varied `unit_price` and `min_threshold` |
| `Inventory_Batches` | 84 | 5 waves covering all 5 `batch_status` values and all 5 expiry risk tiers |
| `Alert_Configurations` | 16 | 12 category-level rules + 4 product-level override rules |
| `Stock_Deduction_Transactions` | 866 | 75 days / 3 months (`828` active + `38` voided) |
| `Disposal_And_Donations` | 26 | 3 months (`13` Discarded, `9` Donated, `4` Liquidated) |

### Seeded Users
| `user_id` | `username` | `role_name` |
| ---: | --- | --- |
| 1 | `pos_terminal_01` | `pos_service` |
| 2 | `pos_terminal_02` | `pos_service` |
| 3 | `clerk_maria` | `inventory_clerk` |
| 4 | `clerk_carlo` | `inventory_clerk` |
| 5 | `mgr_elena` | `warehouse_manager` |
| 6 | `auditor_david` | `compliance_auditor` |

### Batch Waves & Teammate Test Targets
- **Wave A (`batch_id` 1–20):** Historical `'Depleted'` batches (`remaining_quantity = 0`) with 75 days of deductions, disposals, donations, and liquidations for monthly reporting (`summary_monthly_spoilage_and_demand`).
- **Wave B (`batch_id` 21–40):** Near-term and expired stock covering `'Expired'` (21–24), `'Near Expiry'` (25–28), `'Marked Down'` (29–34), and short-shelf `'Active'` (35–40) — triggers daily expiry maintenance and all risk tiers in `v_batch_expiry_risk`.
- **Wave C (`batch_id` 41–60):** Mid-shelf `'Active'` batches (12–24 days to expiry) for FEFO rotation.
- **Wave D (`batch_id` 61–80):** Fresh `'Active'` arrivals (25–45 days to expiry).
- **Wave E (`batch_id` 81–84):** Dedicated **500-unit `'Active'` concurrency stress-test batches** for `scripts/test_concurrency.py`:
  - `batch_id = 81` (`BCH-CONC-001`, `product_id = 1`, Fresh Whole Milk 1L)
  - `batch_id = 82` (`BCH-CONC-006`, `product_id = 6`, Whole Wheat Sandwich Bread)
  - `batch_id = 83` (`BCH-CONC-012`, `product_id = 12`, Chicken Breast Fillet 1kg)
  - `batch_id = 84` (`BCH-CONC-019`, `product_id = 19`, Cold-Pressed Orange Juice 1L)

### Analytical & Accounting Invariants
- **Always filter `is_voided = FALSE`** when computing sales velocity, rolling burn rates, or revenue (`38` voided rows are intentionally seeded in `Stock_Deduction_Transactions`).
- **Exact accounting reconciliation:** Across all 84 seeded batches, `remaining_quantity = initial_quantity - SUM(non-voided quantity_deducted) - SUM(quantity_removed)` with `0` discrepancies.
