<!-- Owner: Sofia | Purpose: Report concurrency test findings. -->

# FreshTrack QA – Concurrency Test Report

## 1. Overview

This report documents the concurrency and transaction-integrity tests performed on the FreshTrack QA database (`freshtrack_qa`).

The tests evaluate whether the database correctly handles simultaneous inventory deductions, FEFO batch allocation, concurrent stock modifications, insufficient-stock conditions, higher-concurrency workloads, and deadlock detection and recovery.

The tests use the `sp_fefo_deduct` stored procedure and controlled transactions with temporary inventory batches.

## 2. Test Environment

| Component | Configuration |
|---|---|
| Database | `freshtrack_qa` |
| DBMS | MySQL 8.0.46 |
| Storage Engine | InnoDB |
| Application Language | Python |
| Database Connector | MySQL Connector/Python |
| Main Procedure | `sp_fefo_deduct` |
| Test Product ID | 21 |
| Original Batch ID | 85 |

The original inventory batch (`batch_id = 85`) was preserved throughout the tests. Its remaining quantity was verified to be 30 units after each test cleanup.

## 3. Concurrency Test Results

### CT-01 – Simultaneous Inventory Deduction

**Objective:** Verify that simultaneous deductions cannot cause inventory to become negative or allow both transactions to consume unavailable stock.

**Test Scenario:**
- Created a temporary batch with 100 units.
- Started two concurrent threads.
- Each thread attempted to deduct 70 units using the stored procedure.
- Both operations used separate database connections.

**Results:**
- One deduction succeeded.
- The other deduction failed because insufficient stock remained.
- Final stock was 30 units.
- No negative inventory was recorded.

**Status:** PASSED

### CT-02 – Concurrent FEFO Batch Allocation

**Objective:** Verify that concurrent deductions correctly follow the First Expired, First Out (FEFO) allocation order across multiple batches.

**Test Scenario:**
- Created three temporary batches containing 40 units each.
- Assigned different expiration dates to establish FEFO order.
- Started two concurrent threads, each requesting 50 units.

**Results:**

| Batch ID | Initial Quantity | Final Quantity |
|---|---:|---:|
| 97 | 40 | 0 |
| 98 | 40 | 0 |
| 99 | 40 | 20 |

Both deductions succeeded, consuming a total of 100 units.

The transaction records showed that deductions were allocated in expiration-date order, with the earliest-expiring available batches consumed first.

**Status:** PASSED

### CT-03 – Concurrent Warehouse Adjustment and POS Deduction

**Objective:** Verify that a warehouse stock adjustment and a POS deduction operating concurrently do not cause a lost update or inconsistent inventory quantity.

**Test Scenario:**
- Created a temporary batch containing 100 units.
- Started a warehouse adjustment and a POS deduction concurrently.
- The warehouse operation adjusted the stock by 10 units.
- The POS operation deducted 20 units through `sp_fefo_deduct`.

**Results:**
- Both operations succeeded.
- The warehouse adjustment was recorded as an Adjustment transaction.
- The POS deduction was recorded as a Point of Sale transaction.
- Final stock was 70 units.
- Both operations were reflected in the transaction records.

**Status:** PASSED

### CT-04 – Insufficient Stock and Transaction Rollback

**Objective:** Verify that the stored procedure rolls back inventory changes when the requested deduction exceeds available stock.

**Test Scenario:**
- Created a temporary batch containing 20 units.
- The original batch contained 30 units.
- Attempted to deduct 60 units when only 50 units were available.

**Results:**
- The stored procedure returned the expected insufficient-stock error.
- The original batch remained at 30 units.
- The temporary batch remained at 20 units.
- No POS deduction transaction was recorded.
- No partial inventory deduction was committed.

**Status:** PASSED

### CT-05 – Higher-Concurrency Stress Test

**Objective:** Evaluate inventory consistency when multiple concurrent transactions attempt to deduct stock from the same available inventory.

**Test Scenario:**
- Created a temporary batch containing 100 units.
- Started 10 concurrent threads using independent database connections.
- Each thread attempted to deduct 10 units through `sp_fefo_deduct`.
- All threads were synchronized using a barrier to begin execution concurrently.

**Results:**

| Verification | Result |
|---|---:|
| Concurrent Threads | 10 |
| Deduction per Thread | 10 units |
| Total Requested | 100 units |
| Successful Threads | 10 |
| Failed Threads | 0 |
| Other Errors | 0 |
| Transaction Records | 10 |
| Non-voided Transactions | 10 |
| Total Quantity Deducted | 100 units |
| Final Remaining Stock | 0 units |
| Final Batch Status | Depleted |

All ten concurrent deductions succeeded. The database recorded ten non-voided transactions, accounting for the full 100-unit deduction.

The final inventory quantity was zero, and the batch status was correctly updated to `Depleted`.

**Status:** PASSED

### CT-06 – Deadlock Handling and Recovery

**Objective:** Verify that MySQL detects deadlocks between concurrent transactions, rolls back one transaction, and allows the surviving transaction to complete.

**Test Scenario:**
- Created two temporary batches, each containing 10 units.
- Started two concurrent transactions using independent database connections.
- Transaction A locked batch 104 first, while Transaction B locked batch 105 first.
- Each transaction then attempted to update the batch locked by the other transaction, creating a circular lock wait.

**Results:**

| Verification | Result |
|---|---:|
| Concurrent Transactions | 2 |
| Deadlocks Detected | 1 |
| Successful Transactions | 1 |
| MySQL Deadlock Error | 1213 |
| Batch 104 Final Quantity | 9 |
| Batch 105 Final Quantity | 9 |
| Transaction Records | 2 |
| Original Batch 85 Remaining | 30 |

MySQL successfully detected the deadlock and rolled back Transaction A with error 1213. Transaction B continued and committed successfully.

Both temporary batches had one unit deducted, and two corresponding non-voided adjustment records were created.

The original batch remained unchanged.

**Status:** PASSED

## 4. Test Summary

| Test ID | Test Description | Status |
|---|---|---|
| CT-01 | Simultaneous Inventory Deduction | PASSED |
| CT-02 | Concurrent FEFO Batch Allocation | PASSED |
| CT-03 | Concurrent Warehouse Adjustment and POS Deduction | PASSED |
| CT-04 | Insufficient Stock and Transaction Rollback | PASSED |
| CT-05 | Higher-Concurrency Stress Test | PASSED |
| CT-06 | Deadlock Handling and Recovery | PASSED |

**Overall Result: 6 out of 6 tests passed.**

## 5. Cleanup Status

All temporary inventory batches and their associated transaction records from CT-01 through CT-06 were removed after their respective tests.

| Test ID | Temporary Batch IDs | Cleanup Status |
|---|---|---|
| CT-01 | 96 | Confirmed |
| CT-02 | 97, 98, 99 | Confirmed |
| CT-03 | 101 | Confirmed |
| CT-04 | 102 | Confirmed |
| CT-05 | 103 | Confirmed |
| CT-06 | 104, 105 | Confirmed |

The original batch (`batch_id = 85`) and its original transaction record (`transaction_id = 1146`) were preserved.

The original batch's remaining quantity was verified to be 30 units after cleanup.

## 6. Issues Observed

During CT-01, a Python deprecation warning related to `cursor.stored_results()` was observed.

The warning did not affect the test outcome or database operations. However, the script should be reviewed in a future maintenance update to replace the deprecated approach with a supported method of consuming stored procedure result sets.

## 7. Conclusion

All six planned concurrency tests successfully passed their respective test scenarios.

The results demonstrate that the tested FreshTrack database operations correctly handled simultaneous inventory deductions, FEFO batch allocation, concurrent warehouse and POS modifications, insufficient-stock rollback, a ten-thread concurrent deduction scenario, and deadlock detection and recovery.

The tests also confirmed that inventory quantities remained consistent and that transaction records accurately reflected successful deductions.

All temporary test data from CT-01 through CT-06 was cleaned up and verified. The original inventory data remained intact.

**Final Concurrency Test Result: PASSED (6/6).**