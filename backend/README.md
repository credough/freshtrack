# FreshTrack PHP Backend

The backend is a small JSON API. It uses PDO to connect to MySQL and calls the
existing FreshTrack stored procedures and views instead of duplicating database
business rules in PHP.

For a beginner-friendly explanation, see [BACKEND_GUIDE.md](BACKEND_GUIDE.md).

## Requirements

- PHP 8.1 or newer
- PHP PDO MySQL extension
- MySQL 8.0 or newer
- The FreshTrack database rebuilt with `scripts/rebuild.sql`

## Start locally

From the repository root:

```powershell
set DB_HOST=127.0.0.1
set DB_PORT=3306
set DB_NAME=freshtrack
set DB_USER=root
set DB_PASSWORD=your-password
php -S 127.0.0.1:8000 -t backend backend/index.php
```

Open `http://127.0.0.1:8000/health` after signing in.

Set `APP_DEBUG=1` only in development. It adds PDO error text to JSON responses.

## Available endpoints

- `GET /health` - Check the API and database connection.
- `POST /login`, `POST /logout`, `GET /me` - Manage the PHP session.
- `GET /products` - List products.
- `GET /users` - List active users for operator selection.
- `GET /categories` - List product categories for filters.
- `GET /batches?product_id=1&status=Active` - List batches and optional filters.
- `GET /expiry-risk` - Read the expiry dashboard view.
- `GET /summary?year=2026&month=12` - Read the monthly report table.
- `GET /transactions` - Read sales, deductions, and void history.
- `GET /disposals` - Read disposal and donation history.
- `POST /disposals` - Record a disposal, donation, or liquidation and update stock safely.
- `POST /summary/refresh` - Rebuild the monthly report table.
- `POST /batch-statuses/evaluate` - Run expiry, depletion, markdown, and alert evaluation.
- `POST /deductions` - Deduct stock using the existing FEFO procedure.
- `POST /transactions/{id}/void` - Void a transaction and return its quantity.

Login uses an HttpOnly PHP session cookie. Run `php backend\set_demo_passwords.php`
once to set active demo accounts to `freshtrack123`; protected endpoints enforce
the signed-in user's role and use that user's ID for stock actions.

Example deduction:

```json
{
  "product_id": 1,
  "quantity": 2,
  "sale_reference": "POS-TEST-001",
  "deduction_type": "Point of Sale"
}
```
