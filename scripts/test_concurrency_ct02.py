# Owner: Sofia | Purpose: Test concurrent FEFO deductions across multiple inventory batches and measure performance.

import mysql.connector
from mysql.connector import Error
from threading import Thread, Barrier, Lock
from getpass import getpass
from time import perf_counter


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

DEDUCTION_QUANTITY = 50
THREAD_COUNT = 2

BATCH_NUMBERS = [
    "QA-CT02-A-20261210",
    "QA-CT02-B-20261210",
    "QA-CT02-C-20261210"
]

BATCH_DATA = [
    {
        "batch_number": "QA-CT02-A-20261210",
        "manufacturing_date": "2026-11-01",
        "expiration_date": "2026-12-11"
    },
    {
        "batch_number": "QA-CT02-B-20261210",
        "manufacturing_date": "2026-11-02",
        "expiration_date": "2026-12-12"
    },
    {
        "batch_number": "QA-CT02-C-20261210",
        "manufacturing_date": "2026-11-03",
        "expiration_date": "2026-12-13"
    }
]

EXPECTED_BATCH_STOCK = 40
ORIGINAL_BATCH_ID = 85
EXPECTED_ORIGINAL_STOCK = 30

DEDUCTION_TYPE = "Internal Transfer"

# Two workers and the main thread synchronize before execution.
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
# CREATE OR VERIFY TEST BATCHES
# ==========================================

def setup_test_batches(password):
    connection = get_connection(password)
    cursor = connection.cursor(dictionary=True)

    try:
        placeholders = ", ".join(["%s"] * len(BATCH_NUMBERS))

        cursor.execute(f"""
            SELECT
                batch_id,
                product_id,
                batch_number,
                manufacturing_date,
                expiration_date,
                initial_quantity,
                remaining_quantity,
                unit_cost,
                current_selling_price,
                batch_status
            FROM inventory_batches
            WHERE batch_number IN ({placeholders})
            ORDER BY expiration_date, batch_id
            FOR UPDATE
        """, BATCH_NUMBERS)

        existing_batches = cursor.fetchall()

        if existing_batches:
            if len(existing_batches) != 3:
                raise Exception(
                    "Only some CT-02 batches exist. "
                    "Check the database before proceeding."
                )

            for expected in BATCH_DATA:
                matches = [
                    batch for batch in existing_batches
                    if batch["batch_number"] == expected["batch_number"]
                ]

                if len(matches) != 1:
                    raise Exception(
                        f"Missing or duplicate batch: "
                        f"{expected['batch_number']}"
                    )

                batch = matches[0]

                valid = (
                    batch["product_id"] == PRODUCT_ID
                    and str(batch["manufacturing_date"])
                        == expected["manufacturing_date"]
                    and str(batch["expiration_date"])
                        == expected["expiration_date"]
                    and batch["initial_quantity"] == EXPECTED_BATCH_STOCK
                    and batch["remaining_quantity"] == EXPECTED_BATCH_STOCK
                    and batch["unit_cost"] == 10.00
                    and batch["current_selling_price"] == 15.00
                    and batch["batch_status"] == "Active"
                )

                if not valid:
                    raise Exception(
                        f"Existing batch {expected['batch_number']} "
                        "has unexpected data or stock. "
                        "No deductions were started."
                    )

            print("\nEXISTING CT-02 BATCHES VERIFIED.")
            print("No duplicate batches were created.")

        else:
            print("\nCREATING CT-02 TEST BATCHES...")

            for batch in BATCH_DATA:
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
                    batch["batch_number"],
                    batch["manufacturing_date"],
                    batch["expiration_date"],
                    EXPECTED_BATCH_STOCK,
                    EXPECTED_BATCH_STOCK,
                    10.00,
                    15.00,
                    "Active"
                ))

            connection.commit()
            print("Three CT-02 batches created successfully.")

        # Retrieve and verify the exact test batches.
        cursor.execute(f"""
            SELECT
                batch_id,
                batch_number,
                expiration_date,
                initial_quantity,
                remaining_quantity
            FROM inventory_batches
            WHERE product_id = %s
              AND batch_number IN ({placeholders})
            ORDER BY expiration_date, batch_id
        """, [PRODUCT_ID] + BATCH_NUMBERS)

        batches = cursor.fetchall()

        if len(batches) != 3:
            raise Exception("Expected exactly three CT-02 batches.")

        if [batch["batch_number"] for batch in batches] != BATCH_NUMBERS:
            raise Exception("CT-02 batch order or identity is incorrect.")

        for batch in batches:
            if (
                batch["initial_quantity"] != EXPECTED_BATCH_STOCK
                or batch["remaining_quantity"] != EXPECTED_BATCH_STOCK
            ):
                raise Exception(
                    f"Unexpected stock in batch {batch['batch_id']}."
                )

        cursor.execute("""
            SELECT remaining_quantity
            FROM inventory_batches
            WHERE batch_id = %s
        """, (ORIGINAL_BATCH_ID,))

        original = cursor.fetchone()

        if (
            original is None
            or original["remaining_quantity"] != EXPECTED_ORIGINAL_STOCK
        ):
            raise Exception("Original batch 85 has unexpected stock.")

        print("\n========== TEST BATCHES VERIFIED ==========")

        for batch in batches:
            print(
                f"Batch {batch['batch_id']}: "
                f"{batch['batch_number']} | "
                f"Expiration: {batch['expiration_date']} | "
                f"Stock: {batch['remaining_quantity']}"
            )

        print(
            "Original batch 85 remaining:",
            original["remaining_quantity"]
        )

        return [batch["batch_id"] for batch in batches]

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
            "message": "Deduction completed.",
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

def verify_results(password, batch_ids):
    verification_start = perf_counter()

    connection = get_connection(password)
    cursor = connection.cursor(dictionary=True)

    try:
        placeholders = ", ".join(["%s"] * len(batch_ids))

        cursor.execute(f"""
            SELECT
                batch_id,
                batch_number,
                remaining_quantity
            FROM inventory_batches
            WHERE batch_id IN ({placeholders})
            ORDER BY expiration_date, batch_id
        """, batch_ids)

        final_batches = cursor.fetchall()

        cursor.execute(f"""
            SELECT
                COUNT(*) AS transaction_count,
                COALESCE(SUM(quantity_deducted), 0)
                    AS total_deducted,
                COALESCE(SUM(is_voided = 0), 0)
                    AS non_voided_count
            FROM stock_deduction_transactions
            WHERE batch_id IN ({placeholders})
              AND deduction_type = %s
        """, batch_ids + [DEDUCTION_TYPE])

        transactions = cursor.fetchone()

        cursor.execute("""
            SELECT remaining_quantity
            FROM inventory_batches
            WHERE batch_id = %s
        """, (ORIGINAL_BATCH_ID,))

        original = cursor.fetchone()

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

        expected_remaining = {
            batch_ids[0]: 0,
            batch_ids[1]: 0,
            batch_ids[2]: 20
        }

        actual_remaining = {
            batch["batch_id"]: batch["remaining_quantity"]
            for batch in final_batches
        }

        print("\n========== DATABASE VERIFICATION ==========")

        for batch in final_batches:
            print(
                f"Batch {batch['batch_id']} "
                f"({batch['batch_number']}): "
                f"{batch['remaining_quantity']} remaining"
            )

        print("Transaction Records:", transactions["transaction_count"])
        print("Non-voided Transactions:", transactions["non_voided_count"])
        print("Total Quantity Deducted:", transactions["total_deducted"])
        print("Original Batch 85 Remaining:", original["remaining_quantity"])

        passed = (
            len(results) == THREAD_COUNT
            and success_count == THREAD_COUNT
            and failure_count == 0
            and error_count == 0
            and len(final_batches) == 3
            and actual_remaining == expected_remaining
            and transactions["transaction_count"] == 4
            and transactions["non_voided_count"] == 4
            and transactions["total_deducted"] == 100
            and original["remaining_quantity"] == EXPECTED_ORIGINAL_STOCK
        )

        print("\n========== CT-02 RESULT ==========")

        print("Successful deductions:", success_count)
        print("Rejected deductions:", failure_count)
        print("Other errors:", error_count)

        if passed:
            print("PASS: Both concurrent deductions succeeded.")
            print("PASS: Stock was deducted across batches in FEFO order.")
            print("PASS: Original batch 85 remained unchanged.")
            print("\nCT-02 PASSED.")
        else:
            print("CT-02 FAILED.")

        verification_time = perf_counter() - verification_start

        return passed, verification_time

    finally:
        cursor.close()
        connection.close()


# ==========================================
# PERFORMANCE SUMMARY
# ==========================================

def display_performance(total_time, verification_time, setup_time):

    response_times = [
        result["response_time"]
        for result in results
        if result["response_time"] > 0
    ]

    success_count = sum(
        result["status"] == "SUCCESS"
        for result in results
    )

    average_response = (
        sum(response_times) / len(response_times)
        if response_times else 0
    )

    throughput = (
        success_count / total_time
        if total_time > 0 else 0
    )

    print("\n========== CT-02 PERFORMANCE RESULTS ==========")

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
    print(f"Batch Setup Time: {setup_time:.6f} seconds")
    print(f"Database Verification Time: {verification_time:.6f} seconds")


# ==========================================
# CLEANUP
# ==========================================

def cleanup_test_data(password, batch_ids):
    connection = get_connection(password)
    cursor = connection.cursor()

    try:
        connection.start_transaction()

        placeholders = ", ".join(["%s"] * len(batch_ids))

        cursor.execute(f"""
            DELETE FROM stock_deduction_transactions
            WHERE batch_id IN ({placeholders})
        """, batch_ids)

        cursor.execute(f"""
            DELETE FROM inventory_batches
            WHERE batch_id IN ({placeholders})
              AND product_id = %s
              AND batch_number IN (%s, %s, %s)
        """, batch_ids + [PRODUCT_ID] + BATCH_NUMBERS)

        connection.commit()

        cursor.execute(f"""
            SELECT COUNT(*)
            FROM inventory_batches
            WHERE batch_id IN ({placeholders})
        """, batch_ids)

        batch_remaining = cursor.fetchone()[0]

        cursor.execute(f"""
            SELECT COUNT(*)
            FROM stock_deduction_transactions
            WHERE batch_id IN ({placeholders})
        """, batch_ids)

        transaction_remaining = cursor.fetchone()[0]

        if batch_remaining != 0 or transaction_remaining != 0:
            raise Exception("Cleanup verification failed.")

        print("Temporary CT-02 batches and transactions cleaned up.")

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

    print("\n========== FRESHTRACK CT-02 ==========")
    print("Concurrent Threads:", THREAD_COUNT)
    print("Deduction per Thread:", DEDUCTION_QUANTITY)
    print("Initial Stock per Test Batch:", EXPECTED_BATCH_STOCK)

    batch_ids = []
    threads = []

    try:
        setup_start = perf_counter()
        batch_ids = setup_test_batches(password)
        setup_time = perf_counter() - setup_start

        for index in range(THREAD_COUNT):
            thread = Thread(
                target=deduction_worker,
                args=(index + 1, password)
            )

            threads.append(thread)
            thread.start()

        # Release both workers together.
        execution_start = perf_counter()
        barrier.wait(timeout=30)

        for thread in threads:
            thread.join()

        total_execution_time = perf_counter() - execution_start

        passed, verification_time = verify_results(password, batch_ids)

        display_performance(
            total_execution_time,
            verification_time,
            setup_time
        )

        if passed:
            choice = input(
                "\nRemove temporary test data? (y/N): "
            ).strip().lower()

            if choice == "y":
                cleanup_test_data(password, batch_ids)
            else:
                print("Temporary CT-02 data retained.")
        else:
            print("Temporary data retained for investigation.")

    except Exception as error:
        print("\nTEST EXECUTION ERROR:", error)
        print("Check the database before attempting cleanup.")

    finally:
        for thread in threads:
            if thread.is_alive():
                thread.join(timeout=35)

        print("\n========== CT-02 EXECUTION FINISHED ==========")


if __name__ == "__main__":
    main()
