import { expect, test } from '@playwright/test';
import type { PersistenceApiClient } from '../api/PersistenceApiClient';
import type { ExecutionReport } from '../models/ExecutionReport';
import { PersistenceService } from '../services/PersistenceService';

const report: ExecutionReport = {
  sessionId: 'SESSION-1',
  lenderId: 'LENDER-1',
  lenderName: 'Test',
  initialWallet: 1000,
  finalWallet: 750,
  totalBorrowers: 1,
  evaluatedBorrowers: 1,
  investedBorrowers: 1,
  skippedBorrowers: 0,
  failedBorrowers: 0,
  totalInvestment: 250,
  records: [{ rule: 'Bulk Lenders', loanId: 'LOAN-1', status: 'FINALIZED', investmentAmount: 250 }],
  errors: [],
};

test('records a confirmed rule immediately and does not send its SUCCESS again in the final report', async () => {
  const investmentCalls: unknown[] = [];
  let reportCalls = 0;
  const api = {
    saveInvestment: async (payload: unknown) => { investmentCalls.push(payload); },
    saveResult: async () => { reportCalls += 1; },
  } as unknown as PersistenceApiClient;
  const service = new PersistenceService(api);

  await service.recordFinalizedInvestments(report.sessionId, report.records);
  await service.result(report);

  expect(investmentCalls).toEqual([{
    sessionId: 'SESSION-1',
    loanId: 'LOAN-1',
    investmentAmount: 250,
    status: 'SUCCESS',
    message: 'Confirmed by Playwright workflow rule=Bulk Lenders',
  }]);
  expect(reportCalls).toBe(1);
});

test('stops the report when a confirmed investment cannot be recorded', async () => {
  let reportCalls = 0;
  const api = {
    saveInvestment: async () => { throw new Error('backend unavailable'); },
    saveResult: async () => { reportCalls += 1; },
  } as unknown as PersistenceApiClient;

  await expect(new PersistenceService(api).result(report)).rejects.toThrow('manual reconciliation required');
  expect(reportCalls).toBe(0);
});


test('persists selected loans as UNKNOWN when the platform outcome is ambiguous', async () => {
  const calls: unknown[] = [];
  const api = {
    saveInvestment: async (payload: unknown) => { calls.push(payload); },
    saveResult: async () => undefined,
  } as unknown as PersistenceApiClient;
  const selected = [
    { rule: 'Bulk Lenders', loanId: 'LOAN-1', status: 'SELECTED' as const, investmentAmount: 250 },
    { rule: 'Bulk Lenders', loanId: 'LOAN-2', status: 'SKIPPED' as const, investmentAmount: 250 },
  ];

  await new PersistenceService(api).recordUnknownInvestments('SESSION-1', selected);

  expect(calls).toEqual([{
    sessionId: 'SESSION-1',
    loanId: 'LOAN-1',
    investmentAmount: 250,
    status: 'UNKNOWN',
    message: 'Continue was invoked but platform outcome could not be confirmed; manual reconciliation required. rule=Bulk Lenders',
  }]);
});


test('persists selected loans as INITIATED exposure reservations before Continue', async () => {
  const calls: unknown[] = [];
  const api = {
    saveInvestment: async (payload: unknown) => { calls.push(payload); },
  } as unknown as PersistenceApiClient;
  const selected = [
    { rule: 'Bulk Lenders', loanId: 'LOAN-1', status: 'SELECTED' as const, investmentAmount: 250 },
    { rule: 'Bulk Lenders', loanId: 'LOAN-2', status: 'SKIPPED' as const, investmentAmount: 250 },
  ];

  await new PersistenceService(api).recordInitiatedInvestments('SESSION-1', selected);

  expect(calls).toEqual([{
    sessionId: 'SESSION-1',
    loanId: 'LOAN-1',
    investmentAmount: 250,
    status: 'INITIATED',
    message: 'Loan selected in LenDenClub UI; awaiting final Continue confirmation. rule=Bulk Lenders',
  }]);
});
