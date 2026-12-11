 <div align="center">
  <img src="docs/freshtrack-logo.png" alt="FreshTrack Logo" width="180" />

  # FreshTrack

  **High-Throughput Inventory, Stock Rotation, and Expiry Alert Database Engine**

  ![MySQL](https://img.shields.io/badge/MySQL-8.0%2B-4479A1?logo=mysql&logoColor=white)
  ![PHP](https://img.shields.io/badge/PHP-PDO-777BB4?logo=php&logoColor=white)
  ![Status](https://img.shields.io/badge/Status-In%20Development-orange)
  ![Course](https://img.shields.io/badge/Course-Database%20Administration-blue)
</div>

## Overview

FreshTrack is a MySQL-based inventory database engine designed to manage perishable goods through batch-level tracking, FEFO stock rotation, automated expiry alerts, and inventory analytics.

## Key Features

- Batch-level inventory tracking
- First-Expired, First-Out (FEFO)
- Automated expiry alerts
- Stock rotation and allocation
- Expiry risk scoring
- Demand and waste analytics
- High-concurrency transaction handling
- Point-in-time recovery using binary logs

## Tech Stack

| Area | Technology |
| --- | --- |
| Database | MySQL 8.0+, InnoDB |
| Backend/Web | PHP with PDO |
| Frontend | HTML, CSS, JavaScript |
| Scheduling | MySQL Event Scheduler |
| Core Concepts | Row-level locking, window functions, summary table, RBAC with MySQL roles, binary logs, mysqldump |

## Getting Started

1. Install MySQL 8.0 or later.
2. Clone this repository and open a terminal at the repository root.
3. Connect with the MySQL client and run `SELECT VERSION();` to verify the server version.
4. Run the rebuild script: `mysql -u root -p < scripts/rebuild.sql`.

For the PHP/PDO JSON backend, see [backend/README.md](backend/README.md).

For the inventory dashboard, see [frontend/README.md](frontend/README.md).

For detailed setup instructions, see the [setup guide](docs/README.md). See [CONTRIBUTING.md](CONTRIBUTING.md) for the team workflow.

## Demo Login

Run `php backend\set_demo_passwords.php` once to set all active accounts to `freshtrack123`.
- `warehouse_manager`: all screens and actions.
- `inventory_clerk`: all screens; dispose and evaluate statuses, but cannot deduct stock.
- `pos_service`: Overview, Inventory, and Expiry risk; can deduct stock only.
- `compliance_auditor`: read-only access to all screens.
Sign in with any active username; API permissions are enforced server-side.

## Project Structure

```text
.
├── .github/
│   └── pull_request_template.md
├── backend/
│   ├── BACKEND_GUIDE.md
│   ├── README.md
│   ├── index.php
│   └── set_demo_passwords.php
├── docs/
│   ├── README.md
│   ├── freshtrack-logo.png
│   ├── concurrency_report.md
│   └── performance_report.md
├── frontend/
│   ├── README.md
│   ├── app.js
│   ├── index.html
│   └── styles.css
├── scripts/
│   ├── pitr_backup.sh
│   ├── rebuild.sql
│   └── test_concurrency.py
├── sql/
│   ├── 00_setup.sql
│   ├── 01_schema.sql
│   ├── 02_seed.sql
│   ├── 03_procedures.sql
│   ├── 04_views.sql
│   ├── 05_rbac.sql
│   └── 06_maintenance.sql
├── CONTEXT.md
└── CONTRIBUTING.md
```

*Developed as a Database Administration course project.*
