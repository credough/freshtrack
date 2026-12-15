<?php

declare(strict_types=1);

/**
 * Handle authentication and session endpoints (/login, /logout, /me).
 */
function handleAuthRoutes(PDO $pdo, string $method, string $path): void
{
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
}

/**
 * Require an authenticated user session for protected endpoints.
 */
function requireAuthenticatedUser(): array
{
    $currentUser = $_SESSION['user'] ?? null;
    if (!is_array($currentUser) || !isset($currentUser['user_id'], $currentUser['role_name'])) {
        respond(401, ['error' => 'Authentication required.']);
    }

    return $currentUser;
}
