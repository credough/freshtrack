# FreshTrack Setup Guide

## Setup

1. Install MySQL 8.0 Community Server and MySQL Workbench.
2. Connect to the server and run `SELECT VERSION();` to verify the installed version is MySQL 8.0 or later.
3. Enable the MySQL Event Scheduler. The rebuild script sets it with `SET GLOBAL event_scheduler = ON;`, which requires the appropriate privilege.
4. Enable binary logging by setting `log_bin` in `my.ini` on Windows. MySQL 8 enables binary logging by default.
5. From the repository root, run `mysql -u root -p < scripts/rebuild.sql` with the MySQL CLI. In MySQL Workbench, run the SQL files manually in order.

## Troubleshooting

- **Version mismatch:** Check the result of `SELECT VERSION();` and use MySQL 8.0 or later.
- **Privilege error for `SET GLOBAL`:** Connect with an account that has the required privilege, such as root.
