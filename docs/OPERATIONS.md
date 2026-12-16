# Operational monitoring

The scheduled GitHub Actions workflow checks configured service health endpoints every 15 minutes and can also be run manually. Configure repository Actions Variables:

- `BACKEND_HEALTH_URL`: externally reachable backend `/actuator/health` URL.
- `RISK_ENGINE_HEALTH_URL`: externally reachable risk-engine `/actuator/health` URL.

Each check requires HTTP success, a JSON `status: UP`, and an `X-Correlation-Id` response header. A failed check fails the workflow and uses the repository's normal GitHub Actions failure notifications. Health endpoints should be exposed through HTTPS and a restricted ingress/network policy; do not expose actuator metrics or environment/configuration endpoints publicly.

The schedule is monitoring, not an on-call paging system. Configure GitHub notification preferences or connect an alerting destination if immediate incident paging is required.
