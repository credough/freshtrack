<?php

declare(strict_types=1);

/**
 * Configure JSON/CORS headers, handle OPTIONS preflight, and start the session.
 */
function bootstrapHttpAndSession(): void
{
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

/**
 * Find the route from the request URL.
 * Query parameters such as ?status=Active are removed here.
 */
function parseRequestPath(): string
{
    $requestUri = $_SERVER['REQUEST_URI'] ?? '/';
    $path = parse_url($requestUri, PHP_URL_PATH);
    $path = is_string($path) ? rtrim($path, '/') : '/';
    if ($path === '') {
        $path = '/';
    }

    return $path;
}
