<?php

declare(strict_types=1);

/**
 * Handle monthly analytics and summary report endpoints.
 */
function handleAnalyticsRoutes(PDO $pdo, array $currentUser, string $method, string $path): void
{
    // Monthly sales and waste report, backed by the existing summary table.
    if ($method === 'GET' && $path === '/summary') {
        requireRole($currentUser, ['warehouse_manager', 'inventory_clerk', 'compliance_auditor']);
        $sql = "SELECT s.*,
                       COALESCE(disposal_values.discarded_value_at_cost, 0) AS discarded_value_at_cost,
                       COALESCE(disposal_values.donated_value_at_cost, 0) AS donated_value_at_cost
                FROM summary_monthly_spoilage_and_demand s
                LEFT JOIN (
                    SELECT YEAR(d.logged_at) AS report_year,
                           MONTH(d.logged_at) AS report_month,
                           b.product_id,
                           ROUND(SUM(CASE WHEN d.action_taken = 'Discarded'
                               THEN d.quantity_removed * b.unit_cost ELSE 0 END), 2) AS discarded_value_at_cost,
                           ROUND(SUM(CASE WHEN d.action_taken = 'Donated'
                               THEN d.quantity_removed * b.unit_cost ELSE 0 END), 2) AS donated_value_at_cost
                    FROM Disposal_And_Donations d
                    JOIN Inventory_Batches b ON b.batch_id = d.batch_id
                    GROUP BY YEAR(d.logged_at), MONTH(d.logged_at), b.product_id
                ) disposal_values
                  ON disposal_values.report_year = s.report_year
                 AND disposal_values.report_month = s.report_month
                 AND disposal_values.product_id = s.product_id";
        $parameters = [];
        $conditions = [];

        if (isset($_GET['year']) && $_GET['year'] !== '') {
            $year = filter_var($_GET['year'], FILTER_VALIDATE_INT);
            if ($year === false) {
                respond(400, ['error' => 'year must be an integer.']);
            }
            $conditions[] = 's.report_year = ?';
            $parameters[] = $year;
        }

        if (isset($_GET['month']) && $_GET['month'] !== '') {
            $month = filter_var($_GET['month'], FILTER_VALIDATE_INT);
            if ($month === false || $month < 1 || $month > 12) {
                respond(400, ['error' => 'month must be from 1 to 12.']);
            }
            $conditions[] = 's.report_month = ?';
            $parameters[] = $month;
        }

        if ($conditions !== []) {
            $sql .= ' WHERE ' . implode(' AND ', $conditions);
        }
        $sql .= ' ORDER BY s.report_year DESC, s.report_month DESC, s.total_sales_qty DESC';

        $statement = $pdo->prepare($sql);
        $statement->execute($parameters);
        respond(200, ['data' => $statement->fetchAll()]);
    }

    // Rebuild the monthly report table from the live transaction data.
    if ($method === 'POST' && $path === '/summary/refresh') {
        requireRole($currentUser, ['warehouse_manager']);
        $pdo->exec('CALL sp_refresh_monthly_summary()');
        respond(200, ['status' => 'refreshed']);
    }
}
