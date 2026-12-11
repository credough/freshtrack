<?php

declare(strict_types=1);

// This is the small backend entry point for FreshTrack.
// It opens one PDO database connection and sends JSON responses.

header('Content-Type: application/json; charset=utf-8');
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if (preg_match('#^https?://(localhost|127\.0\.0\.1)(:\d+)?$#i', $origin)) {
    header("Access-Control-Allow-Origin: {$origin}");
    header('Access-Control-Allow-Credentials: true');
    header('Vary: Origin');
}
header('Access-Control-Allow-Headers: Content-Type');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
    'httponly' => true,
    'samesite' => 'Lax',
]);
session_start();

/**
 * Read database settings from environment variables.
 * These values let the API run locally without a second configuration file.
 */
function envValue(string $name, string $default = ''): string
{
    $value = getenv($name);
    return $value === false || $value === '' ? $default : $value;
}

/**
 * Send one consistent JSON response to the caller.
 */
function respond(int $status, array $body): void
{
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

/**
 * Read a JSON request body and reject malformed JSON.
 */
function jsonBody(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === '' || $raw === false) {
        return [];
    }

    $body = json_decode($raw, true);
    if (!is_array($body)) {
        respond(400, ['error' => 'Request body must be valid JSON.']);
    }

    return $body;
}

/**
 * Require a positive integer. This protects database procedures and queries
 * from negative values or text that cannot be used as an ID.
 */
function requiredPositiveInteger(array $data, string $name): int
{
    if (!array_key_exists($name, $data) || filter_var($data[$name], FILTER_VALIDATE_INT) === false) {
        respond(400, ['error' => "Field '{$name}' must be a positive integer."]);
    }

    $value = (int) $data[$name];
    if ($value <= 0) {
        respond(400, ['error' => "Field '{$name}' must be a positive integer."]);
    }

    return $value;
}

function requireRole(array $user, array $allowedRoles): void
{
    if (!in_array($user['role_name'] ?? '', $allowedRoles, true)) {
        respond(403, ['error' => 'Your role does not allow this action.']);
    }
}

/**
 * Require a non-empty text field, while also trimming accidental spaces.
 */
function requiredText(array $data, string $name): string
{
    $value = isset($data[$name]) ? trim((string) $data[$name]) : '';
    if ($value === '') {
        respond(400, ['error' => "Field '{$name}' is required."]);
    }

    return $value;
}

try {
    $dsn = sprintf(
        'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
        envValue('DB_HOST', '127.0.0.1'),
        envValue('DB_PORT', '3306'),
        envValue('DB_NAME', 'freshtrack')
    );

    $pdo = new PDO(
        $dsn,
        envValue('DB_USER', 'root'),
        envValue('DB_PASSWORD', ''),
        [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]
    );
} catch (PDOException $exception) {
    respond(500, [
        'error' => 'Could not connect to the FreshTrack database.',
        'details' => envValue('APP_DEBUG') === '1' ? $exception->getMessage() : null,
    ]);
}

/**
 * Find the route from the request URL.
 * Query parameters such as ?status=Active are removed here.
 */
$requestUri = $_SERVER['REQUEST_URI'] ?? '/';
$path = parse_url($requestUri, PHP_URL_PATH);
$path = is_string($path) ? rtrim($path, '/') : '/';
if ($path === '') {
    $path = '/';
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

try {
    if ($method === 'POST' && $path === '/login') {
        $body = jsonBody();
        $username = $body['username'] ?? null;
        $password = $body['password'] ?? null;
        if (!is_string($username) || !is_string($password) || trim($username) === '' || $password === '') {
            respond(400, ['error' => 'Enter your username and password.']);
        }

        $statement = $pdo->prepare(
            'SELECT user_id, password_hash, full_name, role_name
             FROM Users
             WHERE username = ? AND is_active = TRUE
             LIMIT 1'
        );
        $statement->execute([trim($username)]);
        $user = $statement->fetch();
        if (!$user || !password_verify($password, $user['password_hash'])) {
            respond(401, ['error' => 'Invalid username or password.']);
        }

        $sessionUser = [
            'user_id' => (int) $user['user_id'],
            'full_name' => $user['full_name'],
            'role_name' => $user['role_name'],
        ];
        session_regenerate_id(true);
        $_SESSION['user'] = $sessionUser;
        respond(200, ['user' => $sessionUser]);
    }

    if ($method === 'POST' && $path === '/logout') {
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $cookie = session_get_cookie_params();
            setcookie(session_name(), '', [
                'expires' => time() - 42000,
                'path' => $cookie['path'],
                'domain' => $cookie['domain'],
                'secure' => $cookie['secure'],
                'httponly' => $cookie['httponly'],
                'samesite' => 'Lax',
            ]);
        }
        session_destroy();
        respond(200, ['status' => 'signed_out']);
    }

    if ($method === 'GET' && $path === '/me') {
        if (!isset($_SESSION['user']) || !is_array($_SESSION['user'])) {
            respond(401, ['error' => 'Authentication required.']);
        }
        respond(200, ['user' => $_SESSION['user']]);
    }

    $currentUser = $_SESSION['user'] ?? null;
    if (!is_array($currentUser) || !isset($currentUser['user_id'], $currentUser['role_name'])) {
        respond(401, ['error' => 'Authentication required.']);
    }

    // Health check: confirms that the PHP server and database both work.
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

    // Monthly sales and waste report, backed by the existing summary table.
    if ($method === 'GET' && $path === '/summary') {
        requireRole($currentUser, ['warehouse_manager', 'inventory_clerk', 'compliance_auditor']);
        $sql = "SELECT s.*,
                       COALESCE(disposal_values.discarded_value_at_cost, 0) AS discarded_value_at_cost,
                       COALESCE(disposal_values.donated_value_at_cost, 0) AS donated_value_at_cost
                FROM summary_monthly_spoilage_and_demand s
                LEFT JOIN (
                    SELECT YEAR(d.logged_at) AS report_year,
                           MONTH(d.logged_at) AS report_month,
                           b.product_id,
                           ROUND(SUM(CASE WHEN d.action_taken = 'Discarded'
                               THEN d.quantity_removed * b.unit_cost ELSE 0 END), 2) AS discarded_value_at_cost,
                           ROUND(SUM(CASE WHEN d.action_taken = 'Donated'
                               THEN d.quantity_removed * b.unit_cost ELSE 0 END), 2) AS donated_value_at_cost
                    FROM Disposal_And_Donations d
                    JOIN Inventory_Batches b ON b.batch_id = d.batch_id
                    GROUP BY YEAR(d.logged_at), MONTH(d.logged_at), b.product_id
                ) disposal_values
                  ON disposal_values.report_year = s.report_year
                 AND disposal_values.report_month = s.report_month
                 AND disposal_values.product_id = s.product_id";
        $parameters = [];
        $conditions = [];

        if (isset($_GET['year']) && $_GET['year'] !== '') {
            $year = filter_var($_GET['year'], FILTER_VALIDATE_INT);
            if ($year === false) {
                respond(400, ['error' => 'year must be an integer.']);
            }
            $conditions[] = 's.report_year = ?';
            $parameters[] = $year;
        }

        if (isset($_GET['month']) && $_GET['month'] !== '') {
            $month = filter_var($_GET['month'], FILTER_VALIDATE_INT);
            if ($month === false || $month < 1 || $month > 12) {
                respond(400, ['error' => 'month must be from 1 to 12.']);
            }
            $conditions[] = 's.report_month = ?';
            $parameters[] = $month;
        }

        if ($conditions !== []) {
            $sql .= ' WHERE ' . implode(' AND ', $conditions);
        }
        $sql .= ' ORDER BY s.report_year DESC, s.report_month DESC, s.total_sales_qty DESC';

        $statement = $pdo->prepare($sql);
        $statement->execute($parameters);
        respond(200, ['data' => $statement->fetchAll()]);
    }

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

    // Rebuild the monthly report table from the live transaction data.
    if ($method === 'POST' && $path === '/summary/refresh') {
        requireRole($currentUser, ['warehouse_manager']);
        $pdo->exec('CALL sp_refresh_monthly_summary()');
        respond(200, ['status' => 'refreshed']);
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

    // Run the existing daily batch-status and markdown rules now.
    if ($method === 'POST' && $path === '/batch-statuses/evaluate') {
        requireRole($currentUser, ['warehouse_manager', 'inventory_clerk']);
        $pdo->exec('CALL sp_evaluate_batch_statuses()');
        respond(200, ['status' => 'evaluated']);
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
