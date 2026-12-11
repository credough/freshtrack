<?php

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$dsn = sprintf(
    'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
    getenv('DB_HOST') ?: '127.0.0.1',
    getenv('DB_PORT') ?: '3306',
    getenv('DB_NAME') ?: 'freshtrack'
);

try {
    $pdo = new PDO($dsn, getenv('DB_USER') ?: 'root', getenv('DB_PASSWORD') ?: '', [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);

    $pdo->beginTransaction();
    $users = $pdo->query(
        'SELECT user_id, username, role_name
         FROM Users WHERE is_active = TRUE ORDER BY role_name, username'
    )->fetchAll();
    $update = $pdo->prepare('UPDATE Users SET password_hash = ? WHERE user_id = ?');
    foreach ($users as $user) {
        $update->execute([password_hash('freshtrack123', PASSWORD_DEFAULT), $user['user_id']]);
    }
    $pdo->commit();

    echo 'Updated passwords for ' . count($users) . " active users.\n";
    foreach ($users as $user) {
        echo $user['username'] . ' (' . $user['role_name'] . ')' . PHP_EOL;
    }
} catch (PDOException $exception) {
    if (isset($pdo) && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    fwrite(STDERR, "Could not update demo passwords. Check the database connection.\n");
    exit(1);
}
