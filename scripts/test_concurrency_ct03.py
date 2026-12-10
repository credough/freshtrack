# Owner: Sofia | Purpose: Test concurrent warehouse adjustment and POS deduction with performance measurements.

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
USER_ID = 1

INITIAL_STOCK = 100

WAREHOUSE_ADJUSTMENT = 10
POS_DEDUCTION = 20

EXPECTED_FINAL_STOCK = 70

ORIGINAL_BATCH_ID = 85
EXPECTED_ORIGINAL_STOCK = 30

DEDUCTION_TYPE = "Point of Sale"
ADJUSTMENT_TYPE = "Adjustment"

# Two workers plus the main thread.
barrier = Barrier(3)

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

def record_result(result):
    with results_lock:
        results.append(result)


def consume_results(cursor):
    """Consume all result sets returned by a CALL statement."""
    while True:
        if cursor.with_rows:
            cursor.fetchall()

        if not cursor.nextset():
            break


# ==========================================
# TEST BATCH CREATION
# ==========================================

def create_test_batch(password):
    connection = get_connection(password)
    cursor = connection.cursor()

    batch_number = (
        "QA-CT03-"
        + datetime.now().strftime("%Y%m%d%H%M%S")
        + "-"
        + uuid.uuid4().hex[:6]
    )

    try:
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
            batch_number,
            "2026-11-01",
            "2027-01-08",
            INITIAL_STOCK,
            INITIAL_STOCK,
            10.00,
            15.00,
            "Active"
        ))

        connection.commit()

        batch_id = cursor.lastrowid

        print("\nTEST BATCH CREATED")
        print("Batch ID:", batch_id)
        print("Batch Number:", batch_number)
        print("Initial Stock:", INITIAL_STOCK)

        return batch_id, batch_number

    finally:
        cursor.close()
        connection.close()


# ==========================================
# PRE-TEST VALIDATION
# ==========================================

def verify_test_batch(password, batch_id, batch_number):
    connection = get_connection(password)
    cursor = connection.cursor(dictionary=True)

    try:
        cursor.execute("""
            SELECT
                batch_id,
                product_id,
                batch_number,
                remaining_quantity,
                batch_status
            FROM inventory_batches
            WHERE batch_id = %s
              AND batch_number = %s
        """, (batch_id, batch_number))

        batch = cursor.fetchone()

        if batch is None:
            raise Exception("Test batch does not exist.")

        if batch["product_id"] != PRODUCT_ID:
            raise Exception("Unexpected product ID.")

        if batch["remaining_quantity"] != INITIAL_STOCK:
            raise Exception("Expected starting stock of 100.")

        if batch["batch_status"] != "Active":
            raise Exception("Test batch is not Active.")

        cursor.execute("""
            SELECT COUNT(*) AS transaction_count
            FROM stock_deduction_transactions
            WHERE batch_id = %s
        """, (batch_id,))

        transaction_count = cursor.fetchone()["transaction_count"]

        if transaction_count != 0:
            raise Exception("Test batch already has transaction records.")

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

        print("\nTEST BATCH VERIFIED")
        print("Batch ID:", batch_id)
        print("Starting Stock:", batch["remaining_quantity"])
        print("Batch Status:", batch["batch_status"])
        print("Original Batch 85 Remaining:", original["remaining_quantity"])

    finally:
        cursor.close()
        connection.close()


# ==========================================
# WAREHOUSE ADJUSTMENT
# ==========================================

def warehouse_adjustment(password, batch_id):
    connection = None
    cursor = None
    response_time = 0

    try:
        connection = get_connection(password)
        cursor = connection.cursor()

        print("Warehouse: Ready.")
        barrier.wait(timeout=30)

        print("Warehouse: Starting adjustment...")

        operation_start = perf_counter()

        connection.start_transaction()

        cursor.execute("""
            SELECT remaining_quantity, batch_status
            FROM inventory_batches
            WHERE batch_id = %s
            FOR UPDATE
        """, (batch_id,))

        row = cursor.fetchone()

        if row is None:
            raise Exception("Test batch not found.")

        current_stock, status = row

        if current_stock < WAREHOUSE_ADJUSTMENT:
            raise Exception("Insufficient stock for warehouse adjustment.")

        if status not in ("Active", "Marked Down", "Near Expiry"):
            raise Exception("Batch is not available for adjustment.")

        cursor.execute("""
            UPDATE inventory_batches
            SET remaining_quantity = remaining_quantity - %s
            WHERE batch_id = %s
        """, (WAREHOUSE_ADJUSTMENT, batch_id))

        cursor.execute("""
            INSERT INTO stock_deduction_transactions (
                batch_id,
                processed_by,
                sale_reference,
                quantity_deducted,
                unit_price,
                deduction_type
            )
            VALUES (%s, %s, NULL, %s, NULL, %s)
        """, (
            batch_id,
            USER_ID,
            WAREHOUSE_ADJUSTMENT,
            ADJUSTMENT_TYPE
        ))

        connection.commit()

        response_time = perf_counter() - operation_start

        record_result({
            "operation": "Warehouse Adjustment",
            "status": "SUCCESS",
            "message": "Adjustment completed.",
            "response_time": response_time
        })

        print(f"Warehouse: SUCCESS ({response_time:.6f} seconds)")

    except Exception as error:
        if connection and connection.in_transaction:
            connection.rollback()

        if response_time == 0 and "operation_start" in locals():
            response_time = perf_counter() - operation_start

        record_result({
            "operation": "Warehouse Adjustment",
            "status": "ERROR",
            "message": str(error),
            "response_time": response_time
        })

        print(
            f"Warehouse: FAILED - {error} "
            f"({response_time:.6f} seconds)"
        )

    finally:
        if cursor:
            cursor.close()

        if connection and connection.is_connected():
            connection.close()


# ==========================================
# POS DEDUCTION
# ==========================================

def pos_deduction(password, sale_reference):
    connection = None
    cursor = None
    response_time = 0

    try:
        connection = get_connection(password)
        cursor = connection.cursor()

        print("POS: Ready.")
        barrier.wait(timeout=30)

        print("POS: Executing deduction...")

        operation_start = perf_counter()

        cursor.execute("""
            CALL sp_fefo_deduct(%s, %s, %s, %s, %s)
        """, (
            PRODUCT_ID,
            POS_DEDUCTION,
            USER_ID,
            sale_reference,
            DEDUCTION_TYPE
        ))

        consume_results(cursor)

        connection.commit()

        response_time = perf_counter() - operation_start

        record_result({
            "operation": "POS Deduction",
            "status": "SUCCESS",
            "message": "POS deduction completed.",
            "response_time": response_time
        })

        print(f"POS: SUCCESS ({response_time:.6f} seconds)")

    except Exception as error:
        if connection and connection.in_transaction:
            connection.rollback()

        if response_time == 0 and "operation_start" in locals():
            response_time = perf_counter() - operation_start

        record_result({
            "operation": "POS Deduction",
            "status": "ERROR",
            "message": str(error),
            "response_time": response_time
        })

        print(
            f"POS: FAILED - {error} "
            f"({response_time:.6f} seconds)"
        )

    finally:
        if cursor:
            cursor.close()

        if connection and connection.is_connected():
            connection.close()


# ==========================================
# DATABASE VERIFICATION
# ==========================================

def verify_results(password, batch_id, sale_reference):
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
        """, (batch_id,))

        batch = cursor.fetchone()

        if batch is None:
            raise Exception("Test batch is missing.")

        cursor.execute("""
            SELECT
                transaction_id,
                quantity_deducted,
                deduction_type,
                sale_reference,
                unit_price,
                is_voided
            FROM stock_deduction_transactions
            WHERE batch_id = %s
            ORDER BY transaction_id
        """, (batch_id,))

        transactions = cursor.fetchall()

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

        error_count = sum(
            result["status"] == "ERROR"
            for result in results
        )

        adjustment_records = [
            transaction for transaction in transactions
            if transaction["deduction_type"] == ADJUSTMENT_TYPE
            and transaction["is_voided"] == 0
        ]

        pos_records = [
            transaction for transaction in transactions
            if transaction["deduction_type"] == DEDUCTION_TYPE
            and transaction["is_voided"] == 0
        ]

        total_deducted = sum(
            transaction["quantity_deducted"]
            for transaction in transactions
            if transaction["is_voided"] == 0
        )

        print("\n========== DATABASE VERIFICATION ==========")
        print("Batch ID:", batch["batch_id"])
        print("Initial Stock:", batch["initial_quantity"])
        print("Remaining Stock:", batch["remaining_quantity"])
        print("Batch Status:", batch["batch_status"])

        print("\nTransaction Records:", len(transactions))

        for transaction in transactions:
            print(
                transaction["deduction_type"],
                "| Quantity:", transaction["quantity_deducted"],
                "| Unit Price:", transaction["unit_price"],
                "| Sale Reference:", transaction["sale_reference"],
                "| Voided:", transaction["is_voided"]
            )

        print("\nTotal Quantity Deducted:", total_deducted)
        print("Original Batch 85 Remaining:", original["remaining_quantity"])

        valid_adjustment = (
            len(adjustment_records) == 1
            and adjustment_records[0]["quantity_deducted"]
                == WAREHOUSE_ADJUSTMENT
            and adjustment_records[0]["unit_price"] is None
            and adjustment_records[0]["sale_reference"] is None
        )

        valid_pos = (
            len(pos_records) == 1
            and pos_records[0]["quantity_deducted"] == POS_DEDUCTION
            and pos_records[0]["sale_reference"] == sale_reference
            and pos_records[0]["unit_price"] == 15.00
        )

        passed = (
            len(results) == 2
            and success_count == 2
            and error_count == 0
            and batch["initial_quantity"] == INITIAL_STOCK
            and batch["remaining_quantity"] == EXPECTED_FINAL_STOCK
            and len(transactions) == 2
            and valid_adjustment
            and valid_pos
            and total_deducted == 30
            and original is not None
            and original["remaining_quantity"] == EXPECTED_ORIGINAL_STOCK
        )

        print("\n========== CT-03 RESULT ==========")
        print("Successful operations:", success_count)
        print("Other errors:", error_count)

        if passed:
            print("PASS: Warehouse adjustment succeeded.")
            print("PASS: POS deduction succeeded.")
            print("PASS: Both transaction records are correct.")
            print("PASS: Final stock is 70.")
            print("PASS: Original batch 85 remained unchanged.")
            print("\nCT-03 PASSED.")
        else:
            print("CT-03 FAILED. Review the results before cleanup.")

        verification_time = perf_counter() - verification_start

        return passed, verification_time

    finally:
        cursor.close()
        connection.close()


# ==========================================
# PERFORMANCE REPORTING
# ==========================================

def display_performance(total_time, setup_time, verification_time):
    successful_operations = sum(
        result["status"] == "SUCCESS"
        for result in results
    )

    response_times = [
        result["response_time"]
        for result in results
    ]

    average_response_time = (
        sum(response_times) / len(response_times)
        if response_times else 0
    )

    throughput = (
        successful_operations / total_time
        if total_time > 0 else 0
    )

    print("\n========== CT-03 PERFORMANCE RESULTS ==========")

    for result in results:
        print(
            f'{result["operation"]} Response Time: '
            f'{result["response_time"]:.6f} seconds '
            f'({result["status"]})'
        )

    print(f"\nTotal Concurrent Execution Time: {total_time:.6f} seconds")
    print(f"Average Response Time: {average_response_time:.6f} seconds")
    print("Successful Operations:", successful_operations)
    print(f"Throughput: {throughput:.4f} successful operations/second")
    print(f"Batch Setup Time: {setup_time:.6f} seconds")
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

        print("Temporary CT-03 batch and transactions cleaned up.")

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

    print("\n========== FRESHTRACK CT-03 ==========")
    print("Warehouse Adjustment:", WAREHOUSE_ADJUSTMENT)
    print("POS Deduction:", POS_DEDUCTION)
    print("Initial Test Stock:", INITIAL_STOCK)

    batch_id = None
    batch_number = None
    threads = []

    setup_start = perf_counter()

    sale_reference = (
        "QA-CT03-POS-"
        + datetime.now().strftime("%Y%m%d%H%M%S")
        + "-"
        + uuid.uuid4().hex[:6]
    )

    try:
        batch_id, batch_number = create_test_batch(password)

        verify_test_batch(password, batch_id, batch_number)

        setup_time = perf_counter() - setup_start

        warehouse_thread = Thread(
            target=warehouse_adjustment,
            args=(password, batch_id)
        )

        pos_thread = Thread(
            target=pos_deduction,
            args=(password, sale_reference)
        )

        threads = [warehouse_thread, pos_thread]

        for thread in threads:
            thread.start()

        # Wait until both workers are ready.
        # Releasing the barrier starts the concurrent execution timer.
        barrier.wait(timeout=30)

        execution_start = perf_counter()

        for thread in threads:
            thread.join()

        total_time = perf_counter() - execution_start

        passed, verification_time = verify_results(
            password,
            batch_id,
            sale_reference
        )

        display_performance(
            total_time,
            setup_time,
            verification_time
        )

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
                print("Temporary CT-03 data retained.")
        else:
            print("Temporary data retained for investigation.")

    except Exception as error:
        print("\nTEST EXECUTION ERROR:", error)
        print("Check the database before attempting cleanup.")

    finally:
        for thread in threads:
            if thread.is_alive():
                thread.join(timeout=35)

        print("\n========== CT-03 EXECUTION FINISHED ==========")


if __name__ == "__main__":
    main()
