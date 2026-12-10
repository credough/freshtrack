# Owner: Sofia | Purpose: Test MySQL deadlock detection, transaction rollback, and performance.

import mysql.connector
from mysql.connector import Error
from threading import Thread, Barrier, BrokenBarrierError
from getpass import getpass
from datetime import datetime
import uuid
import time

# ==========================================
# DATABASE CONFIGURATION
# ==========================================

DB_CONFIG = {
    "host": "localhost",
    "port": 3306,
    "user": "root",
    "database": "freshtrack_qa"
}

PRODUCT_ID = 21
EMPLOYEE_ID = 1
ORIGINAL_BATCH_ID = 85

EXPECTED_STOCK = 10
DEDUCTION_PER_BATCH = 1

# ==========================================
# TEST CONFIGURATION
# ==========================================

RUN_ID = datetime.now().strftime("%Y%m%d%H%M%S")
UNIQUE_ID = uuid.uuid4().hex[:6]

BATCH_A_NUMBER = f"QA-CT06-A-{RUN_ID}-{UNIQUE_ID}"
BATCH_B_NUMBER = f"QA-CT06-B-{RUN_ID}-{UNIQUE_ID}"

# ==========================================
# SHARED TEST RESULTS
# ==========================================

# Only the two worker threads participate.
barrier = Barrier(2)
results = []

# ==========================================
# DATABASE CONNECTION
# ==========================================

def get_connection(password):
    return mysql.connector.connect(
        **DB_CONFIG,
        password=password
    )

# ==========================================
# TRANSACTION WORKER
# ==========================================

def run_transaction(name, first_batch, second_batch, password):

    connection = None
    cursor = None
    response_start = None

    try:
        connection = get_connection(password)
        cursor = connection.cursor()

        connection.start_transaction()

        print(f"{name}: Locking batch {first_batch}...")

        cursor.execute("""
            SELECT remaining_quantity
            FROM inventory_batches
            WHERE batch_id = %s
            FOR UPDATE
        """, (first_batch,))

        first_result = cursor.fetchone()

        if first_result is None:
            raise RuntimeError(
                f"Batch {first_batch} not found."
            )

        print(
            f"{name}: First batch locked. "
            "Waiting at barrier..."
        )

        # Ensure both transactions hold their first locks.
        barrier.wait(timeout=30)

        # Measure the transaction work after synchronization.
        response_start = time.perf_counter()

        print(
            f"{name}: Attempting to update "
            f"batch {second_batch}..."
        )

        # Attempt to acquire the second lock.
        cursor.execute("""
            UPDATE inventory_batches
            SET remaining_quantity =
                remaining_quantity - %s
            WHERE batch_id = %s
              AND remaining_quantity >= %s
        """, (
            DEDUCTION_PER_BATCH,
            second_batch,
            DEDUCTION_PER_BATCH
        ))

        if cursor.rowcount != 1:
            raise RuntimeError(
                f"{name}: Could not update batch {second_batch}."
            )

        # Update the batch already locked by this transaction.
        cursor.execute("""
            UPDATE inventory_batches
            SET remaining_quantity =
                remaining_quantity - %s
            WHERE batch_id = %s
              AND remaining_quantity >= %s
        """, (
            DEDUCTION_PER_BATCH,
            first_batch,
            DEDUCTION_PER_BATCH
        ))

        if cursor.rowcount != 1:
            raise RuntimeError(
                f"{name}: Could not update batch {first_batch}."
            )

        # Record both successful deductions.
        for batch_id in (first_batch, second_batch):
            cursor.execute("""
                INSERT INTO stock_deduction_transactions (
                    batch_id,
                    processed_by,
                    sale_reference,
                    quantity_deducted,
                    unit_price,
                    deduction_type,
                    is_voided
                )
                VALUES (%s, %s, NULL, %s, NULL, 'Adjustment', 0)
            """, (
                batch_id,
                EMPLOYEE_ID,
                DEDUCTION_PER_BATCH
            ))

        connection.commit()

        response_time = time.perf_counter() - response_start

        print(
            f"{name}: SUCCESS - Transaction committed "
            f"({response_time:.6f} seconds)."
        )

        results.append({
            "name": name,
            "status": "SUCCESS",
            "response_time": response_time
        })

    except Error as error:

        if connection and connection.is_connected():
            connection.rollback()

        response_time = (
            time.perf_counter() - response_start
            if response_start is not None else 0
        )

        if error.errno == 1213:
            print(
                f"{name}: DEADLOCK DETECTED "
                f"(Error 1213) ({response_time:.6f} seconds)."
            )

            results.append({
                "name": name,
                "status": "DEADLOCK",
                "response_time": response_time
            })

        else:
            print(f"{name}: DATABASE ERROR - {error}")

            results.append({
                "name": name,
                "status": "ERROR",
                "error": str(error),
                "response_time": response_time
            })

    except BrokenBarrierError:

        if connection and connection.is_connected():
            connection.rollback()

        print(f"{name}: BARRIER ERROR - Synchronization failed.")

        results.append({
            "name": name,
            "status": "ERROR",
            "error": "Barrier synchronization failed.",
            "response_time": 0
        })

    except Exception as error:

        if connection and connection.is_connected():
            connection.rollback()

        response_time = (
            time.perf_counter() - response_start
            if response_start is not None else 0
        )

        print(f"{name}: ERROR - {error}")

        results.append({
            "name": name,
            "status": "ERROR",
            "error": str(error),
            "response_time": response_time
        })

    finally:

        if cursor:
            cursor.close()

        if connection and connection.is_connected():
            connection.close()


# ==========================================
# DATABASE VERIFICATION
# ==========================================

def verify_results(password, batch_a_id, batch_b_id):

    connection = get_connection(password)
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute("""
            SELECT
                batch_id,
                batch_number,
                initial_quantity,
                remaining_quantity,
                batch_status
            FROM inventory_batches
            WHERE batch_id IN (%s, %s)
            ORDER BY batch_id
        """, (batch_a_id, batch_b_id))

        batches = cursor.fetchall()

        cursor.execute("""
            SELECT
                batch_id,
                COUNT(*) AS transaction_count,
                COALESCE(SUM(quantity_deducted), 0)
                    AS total_deducted,
                COALESCE(SUM(is_voided = 0), 0)
                    AS non_voided_count
            FROM stock_deduction_transactions
            WHERE batch_id IN (%s, %s)
            GROUP BY batch_id
            ORDER BY batch_id
        """, (batch_a_id, batch_b_id))

        transactions = cursor.fetchall()

        cursor.execute("""
            SELECT remaining_quantity
            FROM inventory_batches
            WHERE batch_id = %s
        """, (ORIGINAL_BATCH_ID,))

        original = cursor.fetchone()

        deadlock_count = sum(
            result["status"] == "DEADLOCK"
            for result in results
        )

        success_count = sum(
            result["status"] == "SUCCESS"
            for result in results
        )

        error_count = sum(
            result["status"] == "ERROR"
            for result in results
        )

        print("\n========== DATABASE VERIFICATION ==========")

        for batch in batches:
            print(
                f"Batch {batch['batch_id']}: "
                f"Initial={batch['initial_quantity']}, "
                f"Remaining={batch['remaining_quantity']}, "
                f"Status={batch['batch_status']}"
            )

        print("\nSuccessful Transactions:", success_count)
        print("Deadlocks Detected:", deadlock_count)
        print("Other Errors:", error_count)

        print("\nTransaction Records:")

        for transaction in transactions:
            print(
                f"Batch {transaction['batch_id']}: "
                f"Records={transaction['transaction_count']}, "
                f"Deducted={transaction['total_deducted']}, "
                f"Non-voided={transaction['non_voided_count']}"
            )

        print(
            "\nOriginal Batch 85 Remaining:",
            original["remaining_quantity"]
            if original else "NOT FOUND"
        )

        batch_check = (
            len(batches) == 2
            and all(
                batch["initial_quantity"] == EXPECTED_STOCK
                and batch["remaining_quantity"] == 9
                and batch["batch_status"] == "Active"
                for batch in batches
            )
            and {
                batch["batch_number"] for batch in batches
            } == {BATCH_A_NUMBER, BATCH_B_NUMBER}
        )

        transaction_check = (
            len(transactions) == 2
            and all(
                transaction["transaction_count"] == 1
                and transaction["total_deducted"] == 1
                and transaction["non_voided_count"] == 1
                for transaction in transactions
            )
            and {
                transaction["batch_id"]
                for transaction in transactions
            } == {batch_a_id, batch_b_id}
        )

        deadlock_check = deadlock_count == 1
        success_check = success_count == 1
        error_check = error_count == 0 and len(results) == 2

        original_check = (
            original is not None
            and original["remaining_quantity"] == 30
        )

        passed = all([
            batch_check,
            transaction_check,
            deadlock_check,
            success_check,
            error_check,
            original_check
        ])

        print("\n========== CT-06 RESULT ==========")

        if passed:
            print("PASS: One transaction committed successfully.")
            print("PASS: One deadlock was detected (Error 1213).")
            print("PASS: Both batches have 9 units remaining.")
            print("PASS: Two adjustment records were created.")
            print("PASS: Original batch 85 remained unchanged.")
            print("\nCT-06 PASSED.")
        else:
            print("CT-06 FAILED.")
            print("Temporary test data will be retained.")

        return passed

    finally:
        cursor.close()
        connection.close()


# ==========================================
# CLEANUP
# ==========================================

def cleanup(password, batch_a_id, batch_b_id):

    connection = get_connection(password)
    cursor = connection.cursor()

    try:
        connection.start_transaction()

        cursor.execute("""
            DELETE FROM stock_deduction_transactions
            WHERE batch_id IN (%s, %s)
        """, (batch_a_id, batch_b_id))

        cursor.execute("""
            DELETE FROM inventory_batches
            WHERE batch_id = %s
              AND batch_number = %s
        """, (batch_a_id, BATCH_A_NUMBER))

        cursor.execute("""
            DELETE FROM inventory_batches
            WHERE batch_id = %s
              AND batch_number = %s
        """, (batch_b_id, BATCH_B_NUMBER))

        connection.commit()

        cursor.execute("""
            SELECT COUNT(*)
            FROM inventory_batches
            WHERE batch_id IN (%s, %s)
        """, (batch_a_id, batch_b_id))

        batch_remaining = cursor.fetchone()[0]

        cursor.execute("""
            SELECT COUNT(*)
            FROM stock_deduction_transactions
            WHERE batch_id IN (%s, %s)
        """, (batch_a_id, batch_b_id))

        transaction_remaining = cursor.fetchone()[0]

        if batch_remaining == 0 and transaction_remaining == 0:
            print("Temporary batches and transactions cleaned up.")
        else:
            raise Exception("Cleanup verification failed.")

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()


# ==========================================
# MAIN EXECUTION
# ==========================================

def main():

    password = getpass("Enter MySQL root password: ")

    connection = None
    cursor = None

    batch_a_id = None
    batch_b_id = None

    threads = []
    passed = False

    setup_start = time.perf_counter()

    print("\n========== FRESHTRACK CT-06 ==========")
    print("Test: Deadlock Detection")
    print("Starting Stock per Batch:", EXPECTED_STOCK)
    print("Deduction per Batch:", DEDUCTION_PER_BATCH)

    try:
        connection = get_connection(password)
        cursor = connection.cursor(dictionary=True)

        # 1. Verify original inventory.
        cursor.execute("""
            SELECT remaining_quantity
            FROM inventory_batches
            WHERE batch_id = %s
              AND product_id = %s
        """, (ORIGINAL_BATCH_ID, PRODUCT_ID))

        original = cursor.fetchone()

        if not original or original["remaining_quantity"] != 30:
            raise Exception(
                "Original batch 85 starting stock is not 30."
            )

        # 2. Create temporary Batch A.
        cursor.execute("""
            INSERT INTO inventory_batches (
                product_id,
                supplier_name,
                batch_number,
                manufacturing_date,
                expiration_date,
                initial_quantity,
                remaining_quantity,
                unit_cost,
                current_selling_price,
                batch_status
            )
            VALUES (
                %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s
            )
        """, (
            PRODUCT_ID,
            "QA Test Supplier",
            BATCH_A_NUMBER,
            "2026-01-01",
            "2027-01-07",
            EXPECTED_STOCK,
            EXPECTED_STOCK,
            10.00,
            15.00,
            "Active"
        ))

        batch_a_id = cursor.lastrowid

        # 3. Create temporary Batch B.
        cursor.execute("""
            INSERT INTO inventory_batches (
                product_id,
                supplier_name,
                batch_number,
                manufacturing_date,
                expiration_date,
                initial_quantity,
                remaining_quantity,
                unit_cost,
                current_selling_price,
                batch_status
            )
            VALUES (
                %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s
            )
        """, (
            PRODUCT_ID,
            "QA Test Supplier",
            BATCH_B_NUMBER,
            "2026-01-01",
            "2027-01-08",
            EXPECTED_STOCK,
            EXPECTED_STOCK,
            10.00,
            15.00,
            "Active"
        ))

        batch_b_id = cursor.lastrowid

        connection.commit()

        print("\nTEST BATCHES CREATED")
        print("Batch A ID:", batch_a_id)
        print("Batch A Number:", BATCH_A_NUMBER)
        print("Batch B ID:", batch_b_id)
        print("Batch B Number:", BATCH_B_NUMBER)

        print("\nStarting Stock per Batch:", EXPECTED_STOCK)
        print("Original Batch 85 Remaining:",
              original["remaining_quantity"])

        cursor.close()
        cursor = None

        connection.close()
        connection = None

        setup_time = time.perf_counter() - setup_start

        # 4. Start both transactions.
        print("\nStarting two concurrent transactions...")

        thread_a = Thread(
            target=run_transaction,
            args=(
                "Transaction A",
                batch_a_id,
                batch_b_id,
                password
            )
        )

        thread_b = Thread(
            target=run_transaction,
            args=(
                "Transaction B",
                batch_b_id,
                batch_a_id,
                password
            )
        )

        threads = [thread_a, thread_b]

        for thread in threads:
            thread.start()

        # The main thread does NOT join the worker barrier.
        # The workers synchronize with each other as originally designed.
        execution_start = time.perf_counter()

        for thread in threads:
            thread.join()

        execution_time = time.perf_counter() - execution_start

        # 5. Calculate performance measurements.
        response_times = [
            result["response_time"]
            for result in results
        ]

        average_response_time = (
            sum(response_times) / len(response_times)
            if response_times else 0
        )

        successful_operations = sum(
            result["status"] == "SUCCESS"
            for result in results
        )

        throughput = (
            successful_operations / execution_time
            if execution_time > 0 else 0
        )

        # 6. Verify database results.
        verification_start = time.perf_counter()

        passed = verify_results(
            password,
            batch_a_id,
            batch_b_id
        )

        verification_time = time.perf_counter() - verification_start

        # 7. Display performance results.
        print("\n========== CT-06 PERFORMANCE RESULTS ==========")

        for result in sorted(results, key=lambda item: item["name"]):
            print(
                f"{result['name']} Response Time: "
                f"{result['response_time']:.6f} seconds "
                f"({result['status']})"
            )

        print(f"\nTotal Concurrent Execution Time: {execution_time:.6f} seconds")
        print(f"Average Response Time: {average_response_time:.6f} seconds")
        print("Successful Operations:", successful_operations)
        print(f"Throughput: {throughput:.4f} successful operations/second")
        print(f"Batch Setup Time: {setup_time:.6f} seconds")
        print(f"Database Verification Time: {verification_time:.6f} seconds")

        # 8. Offer cleanup only after a successful test.
        if passed:
            answer = input(
                "\nRemove temporary test data? (y/N): "
            ).strip().lower()

            if answer == "y":
                cleanup(
                    password,
                    batch_a_id,
                    batch_b_id
                )
            else:
                print("Temporary test data retained.")

        else:
            print("Temporary data retained for investigation.")

    except Error as error:
        print("\nDATABASE ERROR:", error)
        print("Temporary data retained for inspection.")

    except Exception as error:
        print("\nTEST EXECUTION ERROR:", error)
        print("Temporary data retained for inspection.")

    finally:
        if cursor:
            cursor.close()

        if connection and connection.is_connected():
            connection.close()

        for thread in threads:
            if thread.is_alive():
                thread.join(timeout=5)

        print("\n========== FINAL RESULT ==========")
        print("CT-06:", "PASSED" if passed else "FAILED")


if __name__ == "__main__":
    main()
