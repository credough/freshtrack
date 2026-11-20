# FreshTrack Context

## Project summary

FreshTrack is a batch-level perishable inventory database project covering FEFO stock rotation, automated expiry alerts, expiry risk scoring, demand and waste analytics, and high-concurrency handling.

## Stack

- MySQL 8.0+ with InnoDB
- PHP with PDO
- HTML, CSS, JavaScript, and Bootstrap

## Team relay

Each member submits once. The next member starts after the preceding member's submission is complete.

| Order | Member | Files owned | Starts after |
| --- | --- | --- | --- |
| 1 | Aaron (project lead and integrator) | Repository setup, environment, `sql/00_setup.sql`, `scripts/rebuild.sql` | — |
| 2 | Janeah | `sql/01_schema.sql`, `sql/02_seed.sql` | Aaron |
| 3 | Tamayo | `sql/03_procedures.sql`, `sql/05_rbac.sql` | Janeah |
| 4 | Francis Philip | `sql/04_views.sql` (`v_batch_expiry_risk`) | Tamayo |
| 5 | Kezia | `sql/06_maintenance.sql`, `scripts/pitr_backup.sh` | Francis Philip |
| 6 | Sofia | `scripts/test_concurrency.py`, `docs/concurrency_report.md`, `docs/performance_report.md` | Kezia |

## Shared rules

- Follow the data dictionary in the proposal exactly for table and column names.
- Do not edit another member's file without telling its owner.
