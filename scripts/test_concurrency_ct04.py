# Owner: Sofia | Purpose: Test insufficient-stock validation and transaction rollback with performance measurements.

import mysql.connector
from mysql.connector import Error
import getpass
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

PRODUCT_ID = 21
USER_ID = 1
ORIGINAL_BATCH_ID = 85

STARTING_TEMP_STOCK = 20
REQUESTED_DEDUCTION = 60


# ==========================================
# TEST CONFIGURATION
# ==========================================

RUN_ID = datetime.now().strftime("%Y%m%d%H%M%S")
UNIQUE_ID = uuid.uuid4().hex[:6]

TEMP_BATCH_NUMBER = f"QA-CT04-{RUN_ID}-{UNIQUE_ID}"
SALE_REFERENCE = f"QA-CT04-POS-{RUN_ID}-{UNIQUE_ID}"


# ==========================================
# MAIN EXECUTION
# ==========================================

def main():
    connection = None
    cursor = None

    temp_batch_id = None
    test_passed = False

    setup_time = 0
    response_time = 0
    verification_time = 0
    operation_execution_time = 0

    expected_error_received = False

    password = getpass.getpass("Enter MySQL root password: ")

    try:
        connection = mysql.connector.connect(
            **DB_CONFIG,
            password=password
        )

        cursor = connection.cursor(dictionary=True)

        print("\n========== FRESHTRACK CT-04 ==========")
        print("Insufficient Stock Validation")
        print("Original Batch:", ORIGINAL_BATCH_ID)
        print("Temporary Stock:", STARTING_TEMP_STOCK)
        print("Requested Deduction:", REQUESTED_DEDUCTION)

        # ==========================================
        # 1. BATCH SETUP AND PRE-TEST VALIDATION
        # ==========================================

        setup_start = perf_counter()

        cursor.execute("""
            SELECT remaining_quantity, batch_status
            FROM inventory_batches
            WHERE batch_id = %s
              AND product_id = %s
        """, (ORIGINAL_BATCH_ID, PRODUCT_ID))

        original_batch = cursor.fetchone()

        if not original_batch:
            raise Exception("Original batch 85 was not found.")

        if original_batch["remaining_quantity"] != 30:
            raise Exception(
                "Original batch starting stock is not 30."
            )

        cursor.execute("""
            SELECT batch_id
            FROM inventory_batches
            WHERE batch_number = %s
        """, (TEMP_BATCH_NUMBER,))

        if cursor.fetchone():
            raise Exception("Temporary batch already exists.")

        cursor.execute("""
            SELECT transaction_id
            FROM stock_deduction_transactions
            WHERE sale_reference = %s
        """, (SALE_REFERENCE,))

        if cursor.fetchone():
            raise Exception("Sale reference already exists.")

        # Create temporary test batch.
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
            "2027-01-02",
            STARTING_TEMP_STOCK,
            STARTING_TEMP_STOCK,
            10.00,
            15.00,
            "Active"
        ))

        temp_batch_id = cursor.lastrowid
        connection.commit()

        setup_time = perf_counter() - setup_start

        total_available = (
            original_batch["remaining_quantity"]
            + STARTING_TEMP_STOCK
        )

        print("\nTEST BATCH CREATED")
        print("Batch ID:", temp_batch_id)
        print("Batch Number:", TEMP_BATCH_NUMBER)
        print("Initial Stock:", STARTING_TEMP_STOCK)
        print("Original Batch Stock:", original_batch["remaining_quantity"])
        print("Total Available Stock:", total_available)
        print("Requested Deduction:", REQUESTED_DEDUCTION)

        # ==========================================
        # 2. INSUFFICIENT-STOCK DEDUCTION
        # ==========================================

        print("\nExecuting insufficient-stock deduction...")

        operation_start = perf_counter()

        try:
            cursor.execute("""
                CALL sp_fefo_deduct(
                    %s, %s, %s, %s, %s
                )
            """, (
                PRODUCT_ID,
                REQUESTED_DEDUCTION,
                USER_ID,
                SALE_REFERENCE,
                "Point of Sale"
            ))

            while cursor.nextset():
                pass

            # Unexpected success must be rolled back.
            connection.rollback()

        except Error as error:
            if error.errno == 1644:
                expected_error_received = True
                print("\nEXPECTED ERROR:", error.msg)

                # Explicitly roll back any uncommitted changes.
                connection.rollback()
            else:
                raise

        response_time = perf_counter() - operation_start
        operation_execution_time = response_time

        if not expected_error_received:
            raise Exception(
                "Expected insufficient-stock error 1644 "
                "was not received."
            )

        # ==========================================
        # 3. DATABASE ROLLBACK VERIFICATION
        # ==========================================

        verification_start = perf_counter()

        cursor.close()
        cursor = connection.cursor(dictionary=True)

        cursor.execute("""
            SELECT batch_id, remaining_quantity, batch_status
            FROM inventory_batches
            WHERE batch_id IN (%s, %s)
            ORDER BY batch_id
        """, (ORIGINAL_BATCH_ID, temp_batch_id))

        stock_results = cursor.fetchall()

        stock_by_id = {
            row["batch_id"]: row["remaining_quantity"]
            for row in stock_results
        }

        original_stock = stock_by_id.get(ORIGINAL_BATCH_ID)
        temp_stock = stock_by_id.get(temp_batch_id)

        cursor.execute("""
            SELECT COUNT(*) AS transaction_count
            FROM stock_deduction_transactions
            WHERE sale_reference = %s
              AND is_voided = 0
        """, (SALE_REFERENCE,))

        transaction_count = cursor.fetchone()["transaction_count"]

        cursor.execute("""
            SELECT COUNT(*) AS transaction_count
            FROM stock_deduction_transactions
            WHERE batch_id = %s
        """, (temp_batch_id,))

        temp_transaction_count = cursor.fetchone()["transaction_count"]

        verification_time = perf_counter() - verification_start

        print("\n========== ROLLBACK VERIFICATION ==========")
        print("Original Batch Stock:", original_stock)
        print("Temporary Batch Stock:", temp_stock)
        print("POS Transaction Count:", transaction_count)
        print(
            "Temporary Batch Transaction Count:",
            temp_transaction_count
        )

        # ==========================================
        # 4. TEST RESULT EVALUATION
        # ==========================================

        if (
            expected_error_received
            and original_stock == 30
            and temp_stock == STARTING_TEMP_STOCK
            and transaction_count == 0
            and temp_transaction_count == 0
        ):
            test_passed = True

            print("\nPASS: Insufficient-stock error received.")
            print("PASS: Original batch stock unchanged.")
            print("PASS: Temporary batch stock unchanged.")
            print("PASS: No POS transaction recorded.")
            print("\nCT-04 PASSED.")

        else:
            raise Exception(
                "Rollback verification failed. "
                "Review the database results."
            )

        # ==========================================
        # 5. PERFORMANCE RESULTS
        # ==========================================

        successful_deductions = 0

        # CT-04 is expected to reject the deduction.
        # Therefore, successful deduction throughput is zero.
        throughput = (
            successful_deductions / operation_execution_time
            if operation_execution_time > 0 else 0
        )

        print("\n========== CT-04 PERFORMANCE RESULTS ==========")
        print(
            f"Deduction Response Time: "
            f"{response_time:.6f} seconds (EXPECTED REJECTION)"
        )
        print(
            f"Total Operation Execution Time: "
            f"{operation_execution_time:.6f} seconds"
        )
        print(f"Average Response Time: {response_time:.6f} seconds")
        print("Successful Deductions:", successful_deductions)
        print(
            f"Throughput: {throughput:.4f} "
            "successful deductions/second"
        )
        print(f"Batch Setup Time: {setup_time:.6f} seconds")
        print(
            f"Database Verification Time: "
            f"{verification_time:.6f} seconds"
        )

    except Error as error:
        print("\nDATABASE ERROR:", error)

    except Exception as error:
        print("\nTEST ERROR:", error)

    finally:
        # ==========================================
        # 6. CLEANUP TEMPORARY TEST DATA
        # ==========================================

        if connection and connection.is_connected():
            try:
                if cursor:
                    cursor.close()

                cleanup_cursor = connection.cursor()

                if temp_batch_id is not None:
                    connection.commit()
                    connection.start_transaction()

                    cleanup_cursor.execute("""
                        DELETE FROM stock_deduction_transactions
                        WHERE batch_id = %s
                           OR sale_reference = %s
                    """, (temp_batch_id, SALE_REFERENCE))

                    cleanup_cursor.execute("""
                        DELETE FROM inventory_batches
                        WHERE batch_id = %s
                          AND batch_number = %s
                    """, (temp_batch_id, TEMP_BATCH_NUMBER))

                    connection.commit()

                    cleanup_cursor.execute("""
                        SELECT COUNT(*)
                        FROM inventory_batches
                        WHERE batch_id = %s
                    """, (temp_batch_id,))

                    batch_remaining = cleanup_cursor.fetchone()[0]

                    cleanup_cursor.execute("""
                        SELECT COUNT(*)
                        FROM stock_deduction_transactions
                        WHERE batch_id = %s
                           OR sale_reference = %s
                    """, (temp_batch_id, SALE_REFERENCE))

                    transactions_remaining = cleanup_cursor.fetchone()[0]

                    if (
                        batch_remaining == 0
                        and transactions_remaining == 0
                    ):
                        print(
                            "\nTemporary batch and transactions "
                            "cleaned up."
                        )
                    else:
                        test_passed = False
                        print("WARNING: Cleanup verification failed.")

                cleanup_cursor.close()

            except Error as error:
                test_passed = False
                connection.rollback()
                print("CLEANUP ERROR:", error)

            finally:
                connection.close()

        print("\n========== FINAL RESULT ==========")
        print("CT-04:", "PASSED" if test_passed else "FAILED")


if __name__ == "__main__":
    main()
