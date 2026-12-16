<div align="center">
  <img src="docs/freshtrack-logo.png" alt="FreshTrack Logo" width="180" />

  # FreshTrack

  **Perishable Inventory, Stock Rotation, and Expiry Risk Dashboard**

  ![MySQL](https://img.shields.io/badge/MySQL-8.0%2B-4479A1?logo=mysql&logoColor=white)
  ![PHP](https://img.shields.io/badge/PHP-8.1%2B-777BB4?logo=php&logoColor=white)
  ![Status](https://img.shields.io/badge/Status-In%20Development-orange)
  ![Course](https://img.shields.io/badge/Course-Database%20Administration-blue)
</div>

## Overview

FreshTrack helps teams manage perishable inventory with batch-level stock
tracking, First-Expired, First-Out (FEFO) deductions, expiry risk estimates,
and waste and demand reporting. It includes a browser-based dashboard, a PHP
JSON API, and a MySQL database.

## Project Demo

![FreshTrack system walkthrough](docs/freshtrack.gif)

## Project Roles and Contributions

| Contributor | Role | Recorded project responsibility |
|---|---|---|
| Celindro, Aaron Creed | Project Lead & DevOps Engineer | Project lead/integrator, repository and environment setup, database setup/rebuild |
| Gasis, Janeah Marie | Database Architect | Database schema and seed data |
| Tamayo, Francis John | Database Developer & Security Lead | Stored procedures and database role-based access |
| Conguis, Francis Philip | Data Analyst / Reporting Developer | Expiry-risk database view |
| Villegas, Kezia | Database Administrator (DBA) | Database maintenance, scheduled events, backup work |
| Biando, Sofia Ela | QA & Performance Engineer | Concurrency tests and performance/concurrency reports |

## Features

- Track inventory by product and batch, including quantity and expiry date.
- Deduct stock using FEFO allocation.
- Review expiry risk, projected waste, and low-stock products.
- Record disposals, donations, and liquidations.
- Review transactions and monthly sales and waste reports, and export filtered
  report rows to CSV.
- Use role-based access for warehouse managers, inventory clerks, POS users,
  and compliance auditors.
- Evaluate expiry, depletion, markdown, and alert rules.

## Tech Stack

| Area | Technology |
| --- | --- |
| Database | MySQL 8.0.16+, InnoDB |
| Backend | PHP 8.1+, PDO MySQL JSON API |
| Frontend | HTML, CSS, and JavaScript |
| Database features | Stored procedures, views, event scheduler, row-level locking |

## Requirements

- MySQL 8.0.16 or later
- PHP 8.1 or later with the PDO MySQL extension enabled
- MySQL command-line client

## Run Locally (Windows PowerShell)

1. From the repository root, rebuild the database:

   ```powershell
   cmd /c "mysql -u root -p < scripts\rebuild.sql"
   ```

   **Warning:** The rebuild script drops and recreates the `freshtrack`
   database, so do not run it if you need to keep existing data.

2. In a PowerShell window, configure the database connection. Replace the
   example password with your MySQL password:

   ```powershell
   $env:DB_HOST = "127.0.0.1"
   $env:DB_PORT = "3306"
   $env:DB_NAME = "freshtrack"
   $env:DB_USER = "root"
   $env:DB_PASSWORD = "your-password"
   ```

3. Optional, for demo use only, set all active accounts to the demo password:

   ```powershell
   php backend\set_demo_passwords.php
   ```

   This sets every active account's password to `freshtrack123`. Do not use
   this password outside a local demo.

4. Start the API in that same PowerShell window:

   ```powershell
   php -S 127.0.0.1:8000 -t backend backend\index.php
   ```

5. In a second PowerShell window, from the repository root, start the frontend:

   ```powershell
   php -S 127.0.0.1:8001 -t .
   ```

6. Open <http://127.0.0.1:8001/frontend/> and sign in with an active database
   username. If you ran the demo password script, use `freshtrack123`.

The database rebuild enables MySQL's Event Scheduler and requires an account
with permission to change that setting. For API environment options and
endpoints, see [backend/README.md](backend/README.md). For dashboard details,
see [frontend/README.md](frontend/README.md). See the [database setup
guide](docs/README.md) for additional setup and troubleshooting notes.

## Demo Roles

| Role | Access |
| --- | --- |
| `warehouse_manager` | All screens and actions |
| `inventory_clerk` | All screens; can dispose stock and evaluate batch status |
| `pos_service` | Overview, inventory, and expiry risk; can deduct stock |
| `compliance_auditor` | Read-only access to all screens |

## Project Structure

```text
.
├── backend/
│   ├── includes/          # HTTP and database helpers
│   ├── routes/            # JSON API route handlers
│   ├── index.php          # API entry point
│   ├── README.md
│   └── set_demo_passwords.php
├── docs/                  # Setup, concurrency, and performance documentation
├── frontend/
│   ├── css/
│   ├── js/
│   ├── index.html
│   └── README.md
├── scripts/               # Database rebuild, backup, and concurrency scripts
├── sql/                   # Ordered schema, seed, procedure, view, and RBAC SQL
├── CONTRIBUTING.md
├── CONTEXT.md
├── README.md
└── SCHEMA_GUIDE.md
```

*Developed as a Database Administration course project.*
