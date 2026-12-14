<?php

declare(strict_types=1);

/**
 * Handle POS stock deduction, transaction history, and transaction void endpoints.
 */
function handleDeductionRoutes(PDO $pdo, array $currentUser, string $method, string $path): void
{
    // Transaction history includes product, batch, and operator details.
    if ($method === 'GET' && $path === '/transactions') {
        requireRole($currentUser, ['warehouse_manager', 'inventory_clerk', 'compliance_auditor']);
        $statement = $pdo->query(
            'SELECT t.transaction_id, t.batch_id, t.processed_by, t.sale_reference,
                    t.quantity_deducted, t.unit_price, t.deduction_type, t.is_voided,
                    t.transaction_timestamp, b.batch_number, b.product_id,
                    p.product_name, p.sku, p.category_id, c.category_name,
                    u.full_name AS processed_by_name
             FROM Stock_Deduction_Transactions t
             JOIN Inventory_Batches b ON b.batch_id = t.batch_id
             JOIN Products p ON p.product_id = b.product_id
             JOIN Categories c ON c.category_id = p.category_id
             JOIN Users u ON u.user_id = t.processed_by
             ORDER BY t.transaction_timestamp DESC, t.transaction_id DESC'
        );
        respond(200, ['data' => $statement->fetchAll()]);
    }

    // Deduct FEFO stock by calling the existing database procedure.
    // This is the recommended way to add POS, transfer, or adjustment outflows.
    if ($method === 'POST' && $path === '/deductions') {
        requireRole($currentUser, ['warehouse_manager', 'pos_service']);
        $body = jsonBody();
        $productId = requiredPositiveInteger($body, 'product_id');
        $quantity = requiredPositiveInteger($body, 'quantity');
        $processedBy = (int) $currentUser['user_id'];
        $deductionType = trim((string) ($body['deduction_type'] ?? 'Point of Sale'));

        $allowedTypes = ['Point of Sale', 'Internal Transfer', 'Adjustment'];
        if (!in_array($deductionType, $allowedTypes, true)) {
            respond(400, [
                'error' => 'deduction_type must be Point of Sale, Internal Transfer, or Adjustment.',
            ]);
        }

        $saleReference = null;
        if ($deductionType === 'Point of Sale') {
            $saleReference = requiredText($body, 'sale_reference');
        } elseif (isset($body['sale_reference']) && trim((string) $body['sale_reference']) !== '') {
            $saleReference = trim((string) $body['sale_reference']);
        }

        $statement = $pdo->prepare(
            'CALL sp_fefo_deduct(?, ?, ?, ?, ?)'
        );
        $statement->execute([
            $productId,
            $quantity,
            $processedBy,
            $saleReference,
            $deductionType,
        ]);

        respond(200, [
            'status' => 'deducted',
            'product_id' => $productId,
            'quantity' => $quantity,
            'deduction_type' => $deductionType,
        ]);
    }

    // Void one deduction transaction and return its stock to the batch.
    // The original row is retained for audit history, with is_voided set to TRUE.
    if ($method === 'POST' && preg_match('#^/transactions/([1-9][0-9]*)/void$#', $path, $matches)) {
        requireRole($currentUser, ['warehouse_manager']);
        $transactionId = (int) $matches[1];

        $pdo->beginTransaction();

        $statement = $pdo->prepare(
            'SELECT transaction_id, batch_id, quantity_deducted, is_voided
             FROM Stock_Deduction_Transactions
             WHERE transaction_id = ?
             FOR UPDATE'
        );
        $statement->execute([$transactionId]);
        $transaction = $statement->fetch();

        if (!$transaction) {
            $pdo->rollBack();
            respond(404, ['error' => 'Transaction not found.']);
        }
        if ((bool) $transaction['is_voided']) {
            $pdo->rollBack();
            respond(409, ['error' => 'Transaction is already voided.']);
        }

        $batchStatement = $pdo->prepare(
            'SELECT remaining_quantity, initial_quantity, batch_status
             FROM Inventory_Batches
             WHERE batch_id = ?
             FOR UPDATE'
        );
        $batchStatement->execute([(int) $transaction['batch_id']]);
        $batch = $batchStatement->fetch();

        if (!$batch) {
            $pdo->rollBack();
            respond(404, ['error' => 'Related inventory batch not found.']);
        }

        $newRemaining = min(
            (int) $batch['initial_quantity'],
            (int) $batch['remaining_quantity'] + (int) $transaction['quantity_deducted']
        );

        $updateTransaction = $pdo->prepare(
            'UPDATE Stock_Deduction_Transactions
             SET is_voided = TRUE
             WHERE transaction_id = ?'
        );
        $updateTransaction->execute([$transactionId]);

        $updateBatch = $pdo->prepare(
            'UPDATE Inventory_Batches
             SET remaining_quantity = ?,
                 batch_status = CASE
                     WHEN ? = 0 THEN batch_status
                     WHEN batch_status = \'Depleted\' THEN \'Active\'
                     ELSE batch_status
                 END,
                 status_updated_at = CASE
                     WHEN batch_status = \'Depleted\' THEN CURRENT_TIMESTAMP
                     ELSE status_updated_at
                 END
             WHERE batch_id = ?'
        );
        $updateBatch->execute([
            $newRemaining,
            $newRemaining,
            (int) $transaction['batch_id'],
        ]);

        $pdo->commit();
        respond(200, [
            'status' => 'voided',
            'transaction_id' => $transactionId,
            'returned_quantity' => (int) $transaction['quantity_deducted'],
        ]);
    }
}
