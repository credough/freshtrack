<?php

declare(strict_types=1);

/**
 * Handle batch listing, expiry risk, and batch status evaluation endpoints.
 */
function handleBatchRoutes(PDO $pdo, array $currentUser, string $method, string $path): void
{
    // Batch list with optional product and status filters.
    if ($method === 'GET' && $path === '/batches') {
        $sql = 'SELECT b.*, p.sku, p.product_name, p.category_id, c.category_name,
                       p.unit_of_measure
                FROM Inventory_Batches b
                JOIN Products p ON p.product_id = b.product_id
                JOIN Categories c ON c.category_id = p.category_id';
        $conditions = [];
        $parameters = [];

        if (isset($_GET['product_id']) && $_GET['product_id'] !== '') {
            $productId = filter_var($_GET['product_id'], FILTER_VALIDATE_INT);
            if ($productId === false || $productId <= 0) {
                respond(400, ['error' => 'product_id must be a positive integer.']);
            }
            $conditions[] = 'b.product_id = ?';
            $parameters[] = $productId;
        }

        if (isset($_GET['status']) && $_GET['status'] !== '') {
            $conditions[] = 'b.batch_status = ?';
            $parameters[] = trim((string) $_GET['status']);
        }

        if ($conditions !== []) {
            $sql .= ' WHERE ' . implode(' AND ', $conditions);
        }
        $sql .= ' ORDER BY b.product_id, b.expiration_date, b.batch_id';

        $statement = $pdo->prepare($sql);
        $statement->execute($parameters);
        respond(200, ['data' => $statement->fetchAll()]);
    }

    // Expiry risk dashboard, backed by the existing database view.
    if ($method === 'GET' && $path === '/expiry-risk') {
        $statement = $pdo->query(
            'SELECT * FROM v_batch_expiry_risk
             ORDER BY days_to_expiry ASC, batch_id ASC'
        );
        respond(200, ['data' => $statement->fetchAll()]);
    }

    // Run the existing daily batch-status and markdown rules now.
    if ($method === 'POST' && $path === '/batch-statuses/evaluate') {
        requireRole($currentUser, ['warehouse_manager', 'inventory_clerk']);
        $pdo->exec('CALL sp_evaluate_batch_statuses()');
        respond(200, ['status' => 'evaluated']);
    }
}
