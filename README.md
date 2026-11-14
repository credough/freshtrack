 <div align="center">
  <img src="docs/freshtrack-logo.png" alt="FreshTrack Logo" width="180" />

  # FreshTrack

  **High-Throughput Inventory, Stock Rotation, and Expiry Alert Database Engine**

  ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%2B-4169E1?logo=postgresql&logoColor=white)
  ![Status](https://img.shields.io/badge/Status-In%20Development-orange)
  ![Course](https://img.shields.io/badge/Course-Database%20Administration-blue)
</div>

## Overview

FreshTrack is a PostgreSQL-based inventory database engine designed to manage perishable goods through batch-level tracking, FEFO stock rotation, automated expiry alerts, and inventory analytics.

## Key Features

- Batch-level inventory tracking
- First-Expired, First-Out (FEFO)
- Automated expiry alerts
- Stock rotation and allocation
- Expiry risk scoring
- Demand and waste analytics
- High-concurrency transaction handling
- Point-in-time recovery

## Tech Stack

- **Database:** PostgreSQL 16+
- **Extensions:** pg_cron
- **Core Concepts:** Row-Level Locking, Window Functions, Materialized Views, WAL

---

*Developed as a Database Administration course project.*