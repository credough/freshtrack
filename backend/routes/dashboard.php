<?php

declare(strict_types=1);

/**
 * Handle dashboard reference data, health, and API metadata endpoints.
 */
function handleDashboardRoutes(PDO $pdo, array $currentUser, string $method, string $path): void
{
    // Health check is called before authentication so the login screen can poll it.
    if ($method === 'GET' && $path === '/health') {
        $pdo->query('SELECT 1');
        respond(200, ['status' => 'ok', 'database' => 'connected']);
    }

    // API description.
    if ($method === 'GET' && ($path === '/' || $path === '/api')) {
        respond(200, [
            'name' => 'FreshTrack backend',
            'endpoints' => [
                'POST /login',
                'POST /logout',
                'GET /me',
                'GET /health',
                'GET /products',
                'GET /users',
                'GET /categories',
                'GET /batches',
                'GET /expiry-risk',
                'GET /summary',
                'GET /transactions',
                'GET /disposals',
                'POST /disposals',
                'POST /summary/refresh',
                'POST /deductions',
                'POST /batch-statuses/evaluate',
                'POST /transactions/{id}/void',
            ],
        ]);
    }

    // Product list. This is useful for forms and FEFO stock checks.
    if ($method === 'GET' && $path === '/products') {
        $statement = $pdo->query(
            'SELECT p.product_id, p.category_id, c.category_name, p.sku, p.product_name,
                    p.unit_of_measure, p.unit_price, p.min_threshold, p.is_active
             FROM Products p
             JOIN Categories c ON c.category_id = p.category_id
             ORDER BY p.product_id'
        );
        respond(200, ['data' => $statement->fetchAll()]);
    }

    if ($method === 'GET' && $path === '/users') {
        requireRole($currentUser, ['warehouse_manager', 'inventory_clerk', 'compliance_auditor']);
        $statement = $pdo->query(
            'SELECT user_id, full_name, role_name
             FROM Users
             WHERE is_active = TRUE
             ORDER BY full_name, user_id'
        );
        respond(200, ['data' => $statement->fetchAll()]);
    }

    // Category names are used by the inventory and report filters.
    if ($method === 'GET' && $path === '/categories') {
        $statement = $pdo->query(
            'SELECT category_id, category_name
             FROM Categories
             ORDER BY category_name'
        );
        respond(200, ['data' => $statement->fetchAll()]);
    }
}
