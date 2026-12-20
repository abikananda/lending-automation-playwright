#!/usr/bin/env bash
set -Eeuo pipefail

# Run from a workspace where the four repositories are siblings, or provide
# RISK_ENGINE_DIR, DASHBOARD_BACKEND_DIR, and DASHBOARD_FRONTEND_DIR.
# This script never invokes the live lending spec or LenDenClub authentication.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKSPACE="$(cd "$ROOT/.." && pwd)"
RISK_ENGINE="${RISK_ENGINE_DIR:-$WORKSPACE/lendenclub-risk-engine}"
DASHBOARD_BACKEND="${DASHBOARD_BACKEND_DIR:-$WORKSPACE/lending-dashboard-backend}"
DASHBOARD_FRONTEND="${DASHBOARD_FRONTEND_DIR:-$WORKSPACE/lending-dashboard-frontend}"

require_repo() {
  if [[ ! -f "$1/$2" ]]; then
    echo "Missing repository or marker: $1/$2" >&2
    exit 2
  fi
}

require_repo "$ROOT" "package.json"
require_repo "$RISK_ENGINE" "pom.xml"
require_repo "$DASHBOARD_BACKEND" "pom.xml"
require_repo "$DASHBOARD_FRONTEND" "package.json"

echo "== 1/4 Playwright automation: offline unit and fixture tests =="
(cd "$ROOT" && npm ci && npm run build && LENDER_USERNAME=offline-simulation BACKEND_API_KEY=offline-simulation npm run test:unit && npm run lint)

echo "== 2/4 Risk engine: unit/integration tests =="
(cd "$RISK_ENGINE" && if [[ -x ./mvnw ]]; then ./mvnw -B verify; else mvn -B verify; fi)

echo "== 3/4 Dashboard backend: unit/integration tests =="
(cd "$DASHBOARD_BACKEND" && mvn -B verify)

echo "== 4/4 Dashboard frontend: unit tests and production build =="
(cd "$DASHBOARD_FRONTEND" && npm install --no-audit --no-fund && npm test && npm run lint && npm run build)

echo "OFFLINE CROSS-REPOSITORY SIMULATION CHECKS PASSED"
echo "No LenDenClub login, live borrower browsing, Add Loan, Continue, or real-money action was invoked."
