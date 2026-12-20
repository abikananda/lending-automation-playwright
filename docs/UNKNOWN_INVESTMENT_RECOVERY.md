# Handling an ambiguous lending result

The automation records selected loans as `UNKNOWN` when Continue was invoked but the final LenDenClub confirmation could not be established.

- The workflow stops immediately; it does not retry the financial click.
- The selected loan IDs and approved amounts are sent to the configured investment persistence endpoint as `UNKNOWN`.
- If persistence is not configured or fails, the run reports that manual reconciliation is required. It must not claim the outcome was recorded.
- Before the next lending run, inspect LenDenClub by exact loan ID and reconcile each unresolved record.
- Only record `SUCCESS` or `FAILED` after checking the platform's actual transaction history. Keep unresolved outcomes as `UNKNOWN`.

Do not use live lending as a test. Validate this behavior with offline fixtures and mocks only.
