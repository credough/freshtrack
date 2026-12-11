# FreshTrack Frontend

The frontend is a small, responsive inventory dashboard built with plain HTML,
CSS, and JavaScript. It uses the PHP API in `backend` for its data.

For a beginner-friendly explanation with the complete frontend source, see
[FRONTEND_GUIDE.md](FRONTEND_GUIDE.md).

## Run locally

1. Rebuild the MySQL database if it has not been set up yet. See [the backend
   guide](../backend/BACKEND_GUIDE.md).
2. Start the PHP API from the repository root in one PowerShell window:

   ```powershell
   php -S 127.0.0.1:8000 -t backend backend/index.php
   ```

3. In a second PowerShell window, start the frontend:

   ```powershell
   php -S 127.0.0.1:8001 -t .
   ```

4. Open <http://127.0.0.1:8001/frontend/>.

The project root is used as the static server folder so the page can load its
favicon from `docs/freshtrack-logo.png`. The dashboard connects to the API at
the same computer name on port `8000`.
Make sure the PHP API and MySQL are running. The green connection indicator in
the sidebar shows when the API is reachable.

## Included screens

- **Overview** - Stock totals, low-stock count, and highest expiry risks.
- **Inventory** - Search and filter inventory batches.
- **Expiry risk** - View projected stock risk and waste estimates.
- **Transactions** - Review sales, deductions, disposals, and donations.
- **Reports** - View and refresh monthly sales and waste figures.

The theme control switches between light and dark mode and remembers the choice.
The stock deduction form calls the database's FEFO procedure. Disposal actions
are recorded in the database, and tables support search, filters, sorting, and
pagination. The operator is selected from active users in the deduction form
and is also recorded for disposal actions; the app does not have login yet.
