<?php

declare(strict_types=1);

/**
 * Handle disposal, donation, and liquidation logging endpoints.
 */
function handleDisposalRoutes(PDO $pdo, array $currentUser, string $method, string $path): void
{
    // Disposal history includes the product and person who logged each action.
    if ($method === 'GET' && $path === '/disposals') {
        requireRole($currentUser, ['warehouse_manager', 'inventory_clerk', 'compliance_auditor']);
        $statement = $pdo->query(
            'SELECT d.log_id, d.batch_id, d.logged_by_user_id, d.quantity_removed,
                    d.action_taken, d.recipient_name, d.reason_notes, d.logged_at,
                    b.batch_number, b.product_id, p.product_name, p.sku,
                    p.category_id, c.category_name, u.full_name AS logged_by_name
             FROM Disposal_And_Donations d
             JOIN Inventory_Batches b ON b.batch_id = d.batch_id
             JOIN Products p ON p.product_id = b.product_id
             JOIN Categories c ON c.category_id = p.category_id
             JOIN Users u ON u.user_id = d.logged_by_user_id
             ORDER BY d.logged_at DESC, d.log_id DESC'
        );
        respond(200, ['data' => $statement->fetchAll()]);
    }

    // Record a disposal or donation without double-subtracting when the database
    // already has the stock-reduction trigger.
    if ($method === 'POST' && $path === '/disposals') {
        requireRole($currentUser, ['warehouse_manager', 'inventory_clerk']);
        $body = jsonBody();
        $batchId = requiredPositiveInteger($body, 'batch_id');
        $quantity = requiredPositiveInteger($body, 'quantity');
        $action = $body['action_taken'] ?? null;
        if (!is_string($action)) {
            respond(400, ['error' => 'Choose Discarded, Donated, or Liquidated.']);
        }
        $action = trim($action);
        $allowedActions = ['Discarded', 'Donated', 'Liquidated'];
        if (!in_array($action, $allowedActions, true)) {
            respond(400, ['error' => 'Choose Discarded, Donated, or Liquidated.']);
        }

        $recipientValue = $body['recipient_name'] ?? '';
        if (!is_string($recipientValue)) {
            respond(400, ['error' => 'Recipient name must be text.']);
        }
        $recipient = trim($recipientValue);
        if ($action !== 'Discarded' && $recipient === '') {
            respond(400, ['error' => 'Recipient name is required for donations and liquidations.']);
        }
        if (preg_match_all('/./us', $recipient, $recipientCharacters) === false
            || count($recipientCharacters[0]) > 150) {
            respond(400, ['error' => 'Recipient name must be 150 characters or fewer.']);
        }
        $reasonValue = $body['reason_notes'] ?? '';
        if (!is_string($reasonValue)) {
            respond(400, ['error' => 'Reason notes must be text.']);
        }
        $reason = trim($reasonValue);

        $loggedByUserId = (int) $currentUser['user_id'];
        $triggerStatement = $pdo->prepare(
            'SELECT COUNT(*)
             FROM information_schema.TRIGGERS
             WHERE TRIGGER_SCHEMA = DATABASE()
               AND TRIGGER_NAME = ?'
        );
        $triggerStatement->execute(['trg_disposal_after_insert']);
        $triggerExists = (int) $triggerStatement->fetchColumn() > 0;

        $pdo->beginTransaction();
        $batchStatement = $pdo->prepare(
            'SELECT b.remaining_quantity, b.unit_cost, b.batch_status,
                    CASE WHEN b.batch_status = \'Expired\' OR b.expiration_date < CURDATE()
                         THEN 1 ELSE 0 END AS is_expired,
                    b.batch_number, b.expiration_date, p.product_name, p.sku
             FROM Inventory_Batches b
             JOIN Products p ON p.product_id = b.product_id
             WHERE b.batch_id = ?
             FOR UPDATE'
        );
        $batchStatement->execute([$batchId]);
        $batch = $batchStatement->fetch();

        if (!$batch) {
            $pdo->rollBack();
            respond(404, ['error' => 'That inventory batch could not be found.']);
        }
        if (in_array($action, ['Donated', 'Liquidated'], true) && (int) $batch['is_expired'] === 1) {
            $pdo->rollBack();
            respond(400, ['error' => 'Expired batches cannot be donated or liquidated.']);
        }
        $onHand = (int) $batch['remaining_quantity'];
        if ($onHand <= 0) {
            $pdo->rollBack();
            respond(400, ['error' => 'This batch has no stock left to remove.']);
        }
        if ($quantity > $onHand) {
            $pdo->rollBack();
            respond(400, ['error' => "Only {$onHand} units remain in this batch."]);
        }

        $insertDisposal = $pdo->prepare(
            'INSERT INTO Disposal_And_Donations (
                batch_id, logged_by_user_id, quantity_removed, action_taken,
                recipient_name, reason_notes
             ) VALUES (?, ?, ?, ?, ?, ?)'
        );
        $insertDisposal->execute([
            $batchId,
            $loggedByUserId,
            $quantity,
            $action,
            $recipient !== '' ? $recipient : null,
            $reason !== '' ? $reason : null,
        ]);

        if (!$triggerExists) {
            $newRemaining = $onHand - $quantity;
            $updateBatch = $pdo->prepare(
                'UPDATE Inventory_Batches
                 SET remaining_quantity = ?,
                     batch_status = CASE WHEN ? = 0 THEN \'Depleted\' ELSE batch_status END,
                     status_updated_at = CASE WHEN ? = 0 THEN CURRENT_TIMESTAMP ELSE status_updated_at END
                 WHERE batch_id = ?'
            );
            $updateBatch->execute([$newRemaining, $newRemaining, $newRemaining, $batchId]);
        }

        $disposalLogId = (int) $pdo->lastInsertId();
        $pdo->commit();

        // The report table is a stored summary, so refresh it after the stock
        // transaction commits. A refresh issue must not hide a successful log.
        $reportRefreshed = true;
        try {
            $pdo->exec('CALL sp_refresh_monthly_summary()');
        } catch (PDOException $exception) {
            $reportRefreshed = false;
        }

        respond(201, [
            'status' => 'recorded',
            'log_id' => $disposalLogId,
            'batch_id' => $batchId,
            'product_name' => $batch['product_name'],
            'quantity_removed' => $quantity,
            'action_taken' => $action,
            'remaining_quantity' => max(0, $onHand - $quantity),
            'report_refreshed' => $reportRefreshed,
        ]);
    }
}
