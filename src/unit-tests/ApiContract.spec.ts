import { expect, test } from '@playwright/test';
import { z } from 'zod';

const healthContract = z.object({ status: z.string().min(1) });
const apiErrorContract = z.object({
  timestamp: z.string().datetime({ offset: true }),
  status: z.number().int().min(400).max(599),
  errorCode: z.string().min(1),
  message: z.string().min(1),
  path: z.string().min(1),
  correlationId: z.string().min(1),
});

async function inspectService(baseUrl: string, expectedPaths: string[]): Promise<void> {
  const root = baseUrl.replace(/\/$/, '');
  const healthResponse = await fetch(`${root}/actuator/health`);
  expect(healthResponse.ok, `health endpoint failed: ${root}`).toBeTruthy();
  expect(healthResponse.headers.get('x-correlation-id')).toBeTruthy();
  expect(healthContract.parse(await healthResponse.json()).status).toBe('UP');

  const docsResponse = await fetch(`${root}/v3/api-docs`);
  expect(docsResponse.ok, `OpenAPI endpoint failed: ${root}`).toBeTruthy();
  const openApi = await docsResponse.json() as { paths?: Record<string, unknown> };
  for (const path of expectedPaths) {
    expect(openApi.paths ?? {}).toHaveProperty(path);
  }
}

test('dashboard backend and risk engine expose compatible service contracts', async () => {
  const backend = process.env.BACKEND_CONTRACT_URL;
  const riskEngine = process.env.RISK_ENGINE_CONTRACT_URL;
  test.skip(!backend || !riskEngine,
    'Set BACKEND_CONTRACT_URL and RISK_ENGINE_CONTRACT_URL to run live cross-repository contract checks.');

  await inspectService(backend!, [
    '/api/v1/reports/investment-reconciliation',
    '/api/v1/imports/{id}',
    '/api/v1/imports/{id}/rows',
    '/api/v1/loans/{loanId}/repayment-history',
    '/api/v1/reports/reconciliation-exceptions',
    '/api/v1/reports/portfolio-trend',
    '/api/v1/reports/business-day',
  ]);
  await inspectService(riskEngine!, [
    '/api/borrower/evaluate',
    '/api/investment/status',
  ]);
});

test('standard API error payload has the shared errorCode and correlationId contract', () => {
  const payload = {
    timestamp: '2026-12-17T00:00:00Z',
    status: 400,
    errorCode: 'VALIDATION_ERROR',
    message: 'Request validation failed',
    path: '/api/v1/imports/loan-report',
    correlationId: 'contract-test-123',
  };
  expect(apiErrorContract.parse(payload).errorCode).toBe('VALIDATION_ERROR');
});
