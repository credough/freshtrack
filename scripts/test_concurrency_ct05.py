# Owner: Sofia | Purpose: Test higher-concurrency stock deductions and measure performance.

import mysql.connector
from mysql.connector import Error
from threading import Thread, Barrier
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
PROCESSED_BY = 1
ORIGINAL_BATCH_ID = 85

THREAD_COUNT = 10
DEDUCTION_QUANTITY = 10
EXPECTED_INITIAL_STOCK = 100

DEDUCTION_TYPE = "Internal Transfer"

# ==========================================
# TEST CONFIGURATION
# ==========================================

RUN_ID = datetime.now().strftime("%Y%m%d%H%M%S")
UNIQUE_ID = uuid.uuid4().hex[:6]

TEMP_BATCH_NUMBER = f"QA-CT05-{RUN_ID}-{UNIQUE_ID}"

# ==========================================
# SHARED TEST RESULTS
# ==========================================

barrier = Barrier(THREAD_COUNT + 1)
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
# DEDUCTION WORKER
# ==========================================

def deduction_worker(thread_number, password):
    connection = None
    cursor = None
    response_start = None

    try:
        connection = get_connection(password)
        cursor = connection.cursor()

        print(f"Thread {thread_number}: Ready.")

        # Wait until all workers and the main thread are ready.
        barrier.wait(timeout=60)

        print(f"Thread {thread_number}: Executing deduction...")

        response_start = time.perf_counter()

        cursor.execute("""
            CALL sp_fefo_deduct(
                %s, %s, %s, %s, %s
            )
        """, (
            PRODUCT_ID,
            DEDUCTION_QUANTITY,
            PROCESSED_BY,
            None,
            DEDUCTION_TYPE
        ))

        # Consume all procedure result sets.
        while cursor.nextset():
            pass

        connection.commit()

        response_time = time.perf_counter() - response_start

        results.append({
            "thread": thread_number,
            "status": "SUCCESS",
            "message": "Deduction completed.",
            "response_time": response_time
        })

        print(
            f"Thread {thread_number}: SUCCESS "
            f"({response_time:.6f} seconds)"
        )

    except Error as error:
        if connection and connection.is_connected():
            connection.rollback()

        response_time = (
            time.perf_counter() - response_start
            if response_start is not None else 0
        )

        results.append({
            "thread": thread_number,
            "status": "FAILED",
            "message": str(error),
            "response_time": response_time
        })

        print(
            f"Thread {thread_number}: FAILED "
            f"({response_time:.6f} seconds) - {error}"
        )

    except Exception as error:
        response_time = (
            time.perf_counter() - response_start
            if response_start is not None else 0
        )

        results.append({
            "thread": thread_number,
            "status": "ERROR",
            "message": str(error),
            "response_time": response_time
        })

        print(
            f"Thread {thread_number}: ERROR "
            f"({response_time:.6f} seconds) - {error}"
        )

    finally:
        if cursor:
            cursor.close()

        if connection and connection.is_connected():
            connection.close()


# ==========================================
# VERIFY DATABASE RESULTS
# ==========================================

def verify_results(password, temp_batch_id):
    connection = get_connection(password)
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute("""
            SELECT
                batch_id,
                initial_quantity,
                remaining_quantity,
                batch_status
            FROM inventory_batches
            WHERE batch_id = %s
              AND batch_number = %s
        """, (temp_batch_id, TEMP_BATCH_NUMBER))

        batch = cursor.fetchone()

        if not batch:
            raise Exception("Temporary test batch was not found.")

        cursor.execute("""
            SELECT
                COUNT(*) AS transaction_count,
                COALESCE(SUM(quantity_deducted), 0)
                    AS total_deducted,
                COALESCE(SUM(is_voided = 0), 0)
                    AS non_voided_count
            FROM stock_deduction_transactions
            WHERE batch_id = %s
        """, (temp_batch_id,))

        transactions = cursor.fetchone()

        cursor.execute("""
            SELECT remaining_quantity
            FROM inventory_batches
            WHERE batch_id = %s
        """, (ORIGINAL_BATCH_ID,))

        original_batch = cursor.fetchone()

        success_count = sum(
            result["status"] == "SUCCESS"
            for result in results
        )

        failure_count = sum(
            result["status"] == "FAILED"
            for result in results
        )

        error_count = sum(
            result["status"] == "ERROR"
            for result in results
        )

        expected_total = THREAD_COUNT * DEDUCTION_QUANTITY

        print("\n========== DATABASE VERIFICATION ==========")
        print("Batch ID:", batch["batch_id"])
        print("Initial Stock:", batch["initial_quantity"])
        print("Remaining Stock:", batch["remaining_quantity"])
        print("Batch Status:", batch["batch_status"])

        print("\nSuccessful Threads:", success_count)
        print("Failed Threads:", failure_count)
        print("Other Errors:", error_count)

        print("\nTransaction Records:",
              transactions["transaction_count"])

        print("Non-voided Transactions:",
              transactions["non_voided_count"])

        print("Total Quantity Deducted:",
              transactions["total_deducted"])

        print("Original Batch 85 Remaining:",
              original_batch["remaining_quantity"]
              if original_batch else "NOT FOUND")

        passed = (
            len(results) == THREAD_COUNT
            and success_count == THREAD_COUNT
            and failure_count == 0
            and error_count == 0
            and batch["initial_quantity"] == EXPECTED_INITIAL_STOCK
            and batch["remaining_quantity"] == 0
            and batch["batch_status"] == "Depleted"
            and transactions["transaction_count"] == THREAD_COUNT
            and transactions["non_voided_count"] == THREAD_COUNT
            and transactions["total_deducted"] == expected_total
            and original_batch is not None
            and original_batch["remaining_quantity"] == 30
        )

        print("\n========== CT-05 RESULT ==========")

        if passed:
            print("PASS: All 10 concurrent deductions succeeded.")
            print("PASS: Exactly 10 transaction records created.")
            print("PASS: Total quantity deducted is 100.")
            print("PASS: Temporary batch is depleted.")
            print("PASS: Original batch 85 remained unchanged.")
            print("\nCT-05 PASSED.")
        else:
            print("CT-05 FAILED. Review the results.")

        return passed

    finally:
        cursor.close()
        connection.close()


# ==========================================
# CLEANUP
# ==========================================

def cleanup_test_data(password, temp_batch_id):
    connection = get_connection(password)
    cursor = connection.cursor()

    try:
        cursor.execute("""
            DELETE FROM stock_deduction_transactions
            WHERE batch_id = %s
        """, (temp_batch_id,))

        cursor.execute("""
            DELETE FROM inventory_batches
            WHERE batch_id = %s
              AND batch_number = %s
        """, (temp_batch_id, TEMP_BATCH_NUMBER))

        connection.commit()

        cursor.execute("""
            SELECT COUNT(*)
            FROM inventory_batches
            WHERE batch_id = %s
        """, (temp_batch_id,))

        batch_remaining = cursor.fetchone()[0]

        cursor.execute("""
            SELECT COUNT(*)
            FROM stock_deduction_transactions
            WHERE batch_id = %s
        """, (temp_batch_id,))

        transaction_remaining = cursor.fetchone()[0]

        if batch_remaining == 0 and transaction_remaining == 0:
            print("Temporary batch and transactions cleaned up.")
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
    temp_batch_id = None
    threads = []

    setup_start = time.perf_counter()

    print("\n========== FRESHTRACK CT-05 ==========")
    print("Concurrent Threads:", THREAD_COUNT)
    print("Deduction per Thread:", DEDUCTION_QUANTITY)
    print("Total Requested:", THREAD_COUNT * DEDUCTION_QUANTITY)
    print("Initial Test Stock:", EXPECTED_INITIAL_STOCK)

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

        original_batch = cursor.fetchone()

        if (
            not original_batch
            or original_batch["remaining_quantity"] != 30
        ):
            raise Exception(
                "Original batch 85 starting stock is not 30."
            )

        # 2. Create temporary test batch.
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
            TEMP_BATCH_NUMBER,
            "2026-01-01",
            "2027-01-08",
            EXPECTED_INITIAL_STOCK,
            EXPECTED_INITIAL_STOCK,
            10.00,
            15.00,
            "Active"
        ))

        temp_batch_id = cursor.lastrowid
        connection.commit()

        print("\nTEST BATCH CREATED")
        print("Batch ID:", temp_batch_id)
        print("Batch Number:", TEMP_BATCH_NUMBER)
        print("Initial Stock:", EXPECTED_INITIAL_STOCK)

        # 3. Verify the temporary batch.
        cursor.execute("""
            SELECT
                remaining_quantity,
                batch_status,
                product_id
            FROM inventory_batches
            WHERE batch_id = %s
              AND batch_number = %s
        """, (temp_batch_id, TEMP_BATCH_NUMBER))

        batch = cursor.fetchone()

        if (
            not batch
            or batch["product_id"] != PRODUCT_ID
            or batch["remaining_quantity"] != EXPECTED_INITIAL_STOCK
            or batch["batch_status"] != "Active"
        ):
            raise Exception("Temporary batch verification failed.")

        cursor.execute("""
            SELECT COUNT(*) AS transaction_count
            FROM stock_deduction_transactions
            WHERE batch_id = %s
        """, (temp_batch_id,))

        if cursor.fetchone()["transaction_count"] != 0:
            raise Exception("Temporary batch already has transactions.")

        print("\nTEST BATCH VERIFIED")
        print("Batch ID:", temp_batch_id)
        print("Starting Stock:", batch["remaining_quantity"])
        print("Batch Status:", batch["batch_status"])
        print("Original Batch 85 Remaining:",
              original_batch["remaining_quantity"])

        cursor.close()
        cursor = None
        connection.close()
        connection = None

        setup_time = time.perf_counter() - setup_start

        # 4. Start all ten concurrent threads.
        for index in range(THREAD_COUNT):
            thread = Thread(
                target=deduction_worker,
                args=(index + 1, password)
            )

            threads.append(thread)
            thread.start()

        # Measure only the concurrent execution window.
        barrier.wait(timeout=60)
        execution_start = time.perf_counter()

        for thread in threads:
            thread.join()

        execution_time = time.perf_counter() - execution_start

        # 5. Calculate performance metrics.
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
        passed = verify_results(password, temp_batch_id)
        verification_time = time.perf_counter() - verification_start

        # 7. Display performance results.
        print("\n========== CT-05 PERFORMANCE RESULTS ==========")

        for result in sorted(results, key=lambda item: item["thread"]):
            print(
                f"Thread {result['thread']} Response Time: "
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
            choice = input(
                "\nRemove temporary test data? (y/N): "
            ).strip().lower()

            if choice == "y":
                cleanup_test_data(password, temp_batch_id)
            else:
                print("Temporary data retained for inspection.")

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

        print("\n========== CT-05 EXECUTION FINISHED ==========")


if __name__ == "__main__":
    main()
