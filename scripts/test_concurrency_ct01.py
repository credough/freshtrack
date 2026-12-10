# Owner: Sofia | Purpose: Test concurrent stock deductions and measure execution performance.

import mysql.connector
from mysql.connector import Error
from threading import Thread, Barrier, Lock
from getpass import getpass
from datetime import datetime
from time import perf_counter
import uuid


# ==========================================
# DATABASE CONFIGURATION
# ==========================================

DB_CONFIG = {
    "host": "localhost",
    "port": 3306,
    "user": "root",
    "database": "freshtrack_qa"
}


# ==========================================
# TEST CONFIGURATION
# ==========================================

PRODUCT_ID = 21
PROCESSED_BY = 1

INITIAL_STOCK = 100
DEDUCTION_QUANTITY = 70
THREAD_COUNT = 2

DEDUCTION_TYPE = "Internal Transfer"

barrier = Barrier(THREAD_COUNT + 1)
results = []
results_lock = Lock()


# ==========================================
# DATABASE CONNECTION
# ==========================================

def get_connection(password):
    return mysql.connector.connect(
        **DB_CONFIG,
        password=password
    )


# ==========================================
# RESULT HANDLING
# ==========================================

def consume_results(cursor):
    """Consume all result sets returned by a CALL statement."""
    while True:
        if cursor.with_rows:
            cursor.fetchall()

        if not cursor.nextset():
            break


def record_result(result):
    """Safely record a thread result."""
    with results_lock:
        results.append(result)


# ==========================================
# CREATE TEST BATCH
# ==========================================

def create_test_batch(password):
    connection = get_connection(password)
    cursor = connection.cursor()

    batch_number = (
        "QA-CONC-"
        + datetime.now().strftime("%Y%m%d%H%M%S")
        + "-"
        + uuid.uuid4().hex[:6]
    )

    try:
        cursor.execute("""
            INSERT INTO inventory_batches (
                product_id,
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
                %s,
                %s,
                DATE_SUB(CURDATE(), INTERVAL 1 DAY),
                DATE_ADD(CURDATE(), INTERVAL 1 DAY),
                %s,
                %s,
                1.00,
                2.00,
                'Active'
            )
        """, (
            PRODUCT_ID,
            batch_number,
            INITIAL_STOCK,
            INITIAL_STOCK
        ))

        connection.commit()
        batch_id = cursor.lastrowid

        print("\nTEST BATCH CREATED")
        print("Batch ID:", batch_id)
        print("Batch Number:", batch_number)
        print("Initial Stock:", INITIAL_STOCK)

        return batch_id, batch_number

    except Exception:
        connection.rollback()
        raise

    finally:
        cursor.close()
        connection.close()


# ==========================================
# CONCURRENT DEDUCTION WORKER
# ==========================================

def deduction_worker(thread_number, password):
    connection = None
    cursor = None
    start_time = None

    try:
        connection = get_connection(password)
        cursor = connection.cursor()

        print(f"Thread {thread_number}: Ready.")

        barrier.wait(timeout=30)

        print(f"Thread {thread_number}: Executing deduction...")

        start_time = perf_counter()

        cursor.execute("""
            CALL sp_fefo_deduct(%s, %s, %s, %s, %s)
        """, (
            PRODUCT_ID,
            DEDUCTION_QUANTITY,
            PROCESSED_BY,
            None,
            DEDUCTION_TYPE
        ))

        consume_results(cursor)

        elapsed = perf_counter() - start_time

        record_result({
            "thread": thread_number,
            "status": "SUCCESS",
            "message": "Stock deduction completed.",
            "response_time": elapsed
        })

        print(
            f"Thread {thread_number}: SUCCESS "
            f"({elapsed:.6f} seconds)"
        )

    except Error as error:
        elapsed = (
            perf_counter() - start_time
            if start_time is not None else 0
        )

        record_result({
            "thread": thread_number,
            "status": "FAILED",
            "message": str(error),
            "response_time": elapsed
        })

        print(f"Thread {thread_number}: FAILED - {error}")

    except Exception as error:
        elapsed = (
            perf_counter() - start_time
            if start_time is not None else 0
        )

        record_result({
            "thread": thread_number,
            "status": "ERROR",
            "message": str(error),
            "response_time": elapsed
        })

        print(f"Thread {thread_number}: ERROR - {error}")

    finally:
        if cursor:
            cursor.close()

        if connection and connection.is_connected():
            connection.close()


# ==========================================
# DATABASE VERIFICATION
# ==========================================

def verify_results(password, batch_id, batch_number):
    verification_start = perf_counter()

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
        """, (batch_id, batch_number))

        batch = cursor.fetchone()

        if not batch:
            raise Exception("Test batch could not be found.")

        cursor.execute("""
            SELECT
                COUNT(*) AS transaction_count,
                COALESCE(SUM(quantity_deducted), 0)
                    AS total_deducted
            FROM stock_deduction_transactions
            WHERE batch_id = %s
              AND is_voided = 0
        """, (batch_id,))

        transactions = cursor.fetchone()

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

        print("\n========== DATABASE VERIFICATION ==========")

        print("Batch ID:", batch["batch_id"])
        print("Initial Stock:", batch["initial_quantity"])
        print("Remaining Stock:", batch["remaining_quantity"])
        print("Batch Status:", batch["batch_status"])

        print("Successful Transaction Records:",
              transactions["transaction_count"])

        print("Total Quantity Deducted:",
              transactions["total_deducted"])

        passed = (
            len(results) == THREAD_COUNT
            and success_count == 1
            and failure_count == 1
            and error_count == 0
            and batch["initial_quantity"] == INITIAL_STOCK
            and batch["remaining_quantity"] == 30
            and transactions["transaction_count"] == 1
            and transactions["total_deducted"] == 70
        )

        verification_time = perf_counter() - verification_start

        print("\n========== CONCURRENCY TEST RESULT ==========")

        if passed:
            print("CT-01 PASSED.")
        else:
            print("CT-01 FAILED.")

        print("Successful deductions:", success_count)
        print("Rejected deductions:", failure_count)
        print("Other errors:", error_count)

        return passed, verification_time

    finally:
        cursor.close()
        connection.close()


# ==========================================
# PERFORMANCE SUMMARY
# ==========================================

def display_performance(total_time, verification_time):

    successful_results = [
        result for result in results
        if result["status"] == "SUCCESS"
    ]

    response_times = [
        result["response_time"]
        for result in results
        if result["response_time"] > 0
    ]

    success_count = len(successful_results)

    average_response = (
        sum(response_times) / len(response_times)
        if response_times else 0
    )

    throughput = (
        success_count / total_time
        if total_time > 0 else 0
    )

    print("\n========== CT-01 PERFORMANCE RESULTS ==========")

    for result in sorted(results, key=lambda item: item["thread"]):
        print(
            f"Thread {result['thread']} Response Time: "
            f"{result['response_time']:.6f} seconds "
            f"({result['status']})"
        )

    print(f"\nTotal Concurrent Execution Time: {total_time:.6f} seconds")
    print(f"Average Response Time: {average_response:.6f} seconds")
    print(f"Successful Operations: {success_count}")
    print(f"Throughput: {throughput:.4f} successful operations/second")
    print(f"Database Verification Time: {verification_time:.6f} seconds")


# ==========================================
# CLEANUP
# ==========================================

def cleanup_test_data(password, batch_id, batch_number):
    connection = get_connection(password)
    cursor = connection.cursor()

    try:
        connection.start_transaction()

        cursor.execute("""
            DELETE FROM stock_deduction_transactions
            WHERE batch_id = %s
        """, (batch_id,))

        cursor.execute("""
            DELETE FROM inventory_batches
            WHERE batch_id = %s
              AND batch_number = %s
        """, (batch_id, batch_number))

        connection.commit()

        cursor.execute("""
            SELECT COUNT(*)
            FROM inventory_batches
            WHERE batch_id = %s
              AND batch_number = %s
        """, (batch_id, batch_number))

        batch_remaining = cursor.fetchone()[0]

        cursor.execute("""
            SELECT COUNT(*)
            FROM stock_deduction_transactions
            WHERE batch_id = %s
        """, (batch_id,))

        transaction_remaining = cursor.fetchone()[0]

        if batch_remaining != 0 or transaction_remaining != 0:
            raise Exception("Cleanup verification failed.")

        print("Temporary test batch and transactions cleaned up.")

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
    password = getpass("MySQL root password: ")

    print("\n========== FRESHTRACK CT-01 ==========")
    print("Concurrent Threads:", THREAD_COUNT)
    print("Deduction per Thread:", DEDUCTION_QUANTITY)
    print("Initial Test Stock:", INITIAL_STOCK)

    batch_id = None
    batch_number = None
    threads = []

    try:
        batch_id, batch_number = create_test_batch(password)

        for index in range(THREAD_COUNT):
            thread = Thread(
                target=deduction_worker,
                args=(index + 1, password)
            )

            threads.append(thread)
            thread.start()

        # Measure the concurrent execution window.
        barrier.wait(timeout=30)
        execution_start = perf_counter()

        for thread in threads:
            thread.join()

        total_execution_time = perf_counter() - execution_start

        passed, verification_time = verify_results(
            password,
            batch_id,
            batch_number
        )

        display_performance(
            total_execution_time,
            verification_time
        )

        print("\n========== CT-01 SUMMARY ==========")
        print("Product ID:", PRODUCT_ID)
        print("Test Batch ID:", batch_id)
        print("Requested per Thread:", DEDUCTION_QUANTITY)

        if passed:
            choice = input(
                "\nRemove temporary test data? (y/N): "
            ).strip().lower()

            if choice == "y":
                cleanup_test_data(
                    password,
                    batch_id,
                    batch_number
                )
            else:
                print("Temporary test data retained.")
        else:
            print("Temporary data retained for investigation.")

    except Exception as error:
        print("\nTEST EXECUTION ERROR:", error)
        print("Check the database before attempting cleanup.")

    finally:
        for thread in threads:
            if thread.is_alive():
                thread.join(timeout=35)

        print("\n========== CT-01 EXECUTION FINISHED ==========")


if __name__ == "__main__":
    main()
