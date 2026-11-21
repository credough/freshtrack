-- Run from the repository root using the MySQL CLI:
-- mysql -u root -p < scripts/rebuild.sql
-- Alternatively, run SOURCE scripts/rebuild.sql; inside the MySQL client.
-- In MySQL Workbench, run each file manually in the order listed below.

SOURCE sql/00_setup.sql;
SOURCE sql/01_schema.sql;
SOURCE sql/02_seed.sql;
SOURCE sql/03_procedures.sql;
SOURCE sql/04_views.sql;
SOURCE sql/05_rbac.sql;
SOURCE sql/06_maintenance.sql;
