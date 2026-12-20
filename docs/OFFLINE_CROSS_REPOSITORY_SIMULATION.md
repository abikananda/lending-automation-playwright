# Cross-repository offline lending simulation

## Purpose

Exercise the financial lifecycle with deterministic fixtures and in-memory API adapters. It does not authenticate to LenDenClub, browse live borrower cards, click Add Loan/Continue, or move money.

## Scenarios

The Playwright automation unit suite exercises the real automation-layer services (BorrowerService, InvestmentService, PersistenceService, and the NPA identity matcher) with in-memory adapters:

1. Successful evaluation, wallet reservation, INITIATED persistence, and SUCCESS finalization.
2. Duplicate borrower cards sharing a stable loan ID; the second reservation is rejected.
3. Fresh wallet lower than the proposed amount; reservation fails closed.
4. Risk-engine timeout; no investment reservation is created.
5. Ambiguous browser result; UNKNOWN is persisted and blind INITIATED retry is rejected by the fake ledger.
6. Ambiguous NPA identity; no automatic identity choice is made.

The fixture in fixtures/offline-simulation/lifecycle.json is synthetic and contains no personal or production data.

## Prerequisites

- Node.js 20 or 22 and npm.
- Java 17 for the risk engine and Java 21 for the dashboard backend.
- Maven (the risk engine wrapper is used when present).
- Chromium for Playwright unit tests; the runner installs it locally.
- Docker only if a repository test profile enables Testcontainers.

## Run one repository

    npm ci
    npm run build
    npm run test:unit

## Run all four repositories

Check out the four repositories as sibling directories (or set RISK_ENGINE_DIR, DASHBOARD_BACKEND_DIR, and DASHBOARD_FRONTEND_DIR), then run:

    bash scripts/run-cross-repository-offline-simulation.sh

The runner invokes only offline unit/integration tests and builds. It intentionally does not invoke npm run auth or the live lending spec in the Playwright automation repository.

## Scope and limitations

This is a deterministic cross-repository regression gate, not a production deployment rehearsal. The orchestration test exercises the automation's real service classes with in-memory risk-engine/persistence adapters. The risk engine and dashboard backend run their own test suites, while the frontend runs Angular tests and a build. It does not start all four production services together, validate production credentials, or prove LenDenClub's current DOM selectors. A later service-level environment can add disposable MySQL and authenticated backend-to-backend contract tests without exposing production systems.
