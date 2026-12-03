# JERUNG HD frontend

Use Node.js 20 or later. From the repository root, run `npm --prefix frontend run build`.
Serve `frontend/dist/` with a static HTTP server that supports directory indexes.

- `/` opens the landing page.
- `/joyniky/` opens the admin preview.
- `/?audit=1` enables the simulated processing workflow.

Publish only `dist/` when sharing a development preview. The audit and admin
screens require backend integration before production deployment. See
[TESTING-NOTES.txt](TESTING-NOTES.txt) for the original Fix 10 notes.
