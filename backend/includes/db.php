<?php

declare(strict_types=1);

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
 * Open the PDO database connection for FreshTrack.
 */
function createDatabaseConnection(): PDO
{
    try {
        $dsn = sprintf(
            'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
            envValue('DB_HOST', '127.0.0.1'),
            envValue('DB_PORT', '3306'),
            envValue('DB_NAME', 'freshtrack')
        );

        return new PDO(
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
}
