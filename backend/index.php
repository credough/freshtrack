<?php

declare(strict_types=1);

// This is the backend entry point for FreshTrack.
// It wires the shared HTTP/DB helpers and domain route modules, opens one PDO
// database connection, and sends JSON responses.

require_once __DIR__ . '/includes/http.php';
require_once __DIR__ . '/includes/db.php';
require_once __DIR__ . '/routes/login.php';
require_once __DIR__ . '/routes/dashboard.php';
require_once __DIR__ . '/routes/batch_risk.php';
require_once __DIR__ . '/routes/monthly_reports.php';
require_once __DIR__ . '/routes/pos_deduction.php';
require_once __DIR__ . '/routes/disposal_donations.php';

bootstrapHttpAndSession();

$pdo = createDatabaseConnection();

$path = parseRequestPath();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

try {
    handleAuthRoutes($pdo, $method, $path);

    if ($method === 'GET' && $path === '/health') {
        handleDashboardRoutes($pdo, [], $method, $path);
    }

    $currentUser = requireAuthenticatedUser();

    handleDashboardRoutes($pdo, $currentUser, $method, $path);
    handleBatchRoutes($pdo, $currentUser, $method, $path);
    handleAnalyticsRoutes($pdo, $currentUser, $method, $path);
    handleDeductionRoutes($pdo, $currentUser, $method, $path);
    handleDisposalRoutes($pdo, $currentUser, $method, $path);

    respond(404, ['error' => 'Endpoint not found.']);
} catch (PDOException $exception) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }

    $sqlState = $exception->errorInfo[0] ?? null;
    respond(
        in_array($sqlState, ['45000', '23000'], true) ? 400 : 500,
        [
            'error' => 'The database could not complete this request.',
            'details' => envValue('APP_DEBUG') === '1' ? $exception->getMessage() : null,
        ]
    );
} catch (Throwable $exception) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }

    respond(500, [
        'error' => 'An unexpected server error occurred.',
        'details' => envValue('APP_DEBUG') === '1' ? $exception->getMessage() : null,
    ]);
}
