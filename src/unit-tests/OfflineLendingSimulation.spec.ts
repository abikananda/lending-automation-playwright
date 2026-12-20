import { expect, test } from '@playwright/test';
import { BorrowerService } from '../services/BorrowerService';
import { InvestmentService } from '../services/InvestmentService';
import { matchNpaBorrower } from '../services/NpaBorrowerMatcher';
import { PersistenceService } from '../services/PersistenceService';
import type { Borrower } from '../models/Borrower';
import type { BorrowerExecutionRecord } from '../models/ExecutionReport';
import type { EvaluationResponse } from '../models/EvaluationResponse';
import type { Lender } from '../models/LenderData';

type LedgerStatus = 'INITIATED' | 'UNKNOWN' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'REJECTED';
type LedgerEntry = { sessionId: string; loanId: string; investmentAmount: number; status: LedgerStatus };

class OfflineLedger {
  readonly entries = new Map<string, LedgerEntry>();
  readonly borrowerWrites: Borrower[] = [];
  readonly evaluationWrites: EvaluationResponse[] = [];

  async saveBorrower(value: Borrower): Promise<void> { this.borrowerWrites.push(value); }
  async saveEvaluation(value: EvaluationResponse): Promise<void> { this.evaluationWrites.push(value); }

  async saveInvestment(value: LedgerEntry): Promise<void> {
    const key = value.sessionId + ':' + value.loanId;
    const current = this.entries.get(key);
    if (current?.status === 'SUCCESS' && value.status !== 'SUCCESS') {
      throw new Error('A successful investment cannot be downgraded');
    }
    if (current?.status === 'UNKNOWN' && value.status === 'INITIATED') {
      throw new Error('UNKNOWN investment requires reconciliation; blind retry blocked');
    }
    if (current && current.investmentAmount !== value.investmentAmount) {
      throw new Error('Investment amount conflict for stable loan identity');
    }
    this.entries.set(key, value);
  }
}

const borrower: Borrower = {
  loanId: 'LC-LOAN-1001',
  name: 'Offline Test Borrower',
  creditScore: 760,
  lendenScore: 780,
  income: 80000,
  loanAmount: 30000,
  interestRate: 24,
  tenure: 6,
  emi: 5000,
  age: 32,
  borrowerType: 'SALARIED',
  repeated: false,
};

function createServices(evaluationFailure = false) {
  const ledger = new OfflineLedger();
  const persistenceApi = {
    saveBorrower: async (_sessionId: string, value: Borrower) => ledger.saveBorrower(value),
    saveEvaluation: async (value: EvaluationResponse) => ledger.saveEvaluation(value),
    saveInvestment: async (value: LedgerEntry) => ledger.saveInvestment(value),
  };
  const evaluationApi = {
    evaluateBorrower: async (_rule: string, request: { sessionId: string; loanId: string }) => {
      if (evaluationFailure) throw new Error('Simulated risk-engine timeout');
      return {
        loanId: request.loanId,
        sessionId: request.sessionId,
        decision: 'INVEST',
        riskLevel: 'LOW',
        investmentAmount: 250,
        rule: 'SALARIED',
        reason: 'Offline fixture approval',
        evaluationId: 101,
      } satisfies EvaluationResponse;
    },
  };
  return {
    ledger,
    persistence: new PersistenceService(persistenceApi as never),
    borrowers: new BorrowerService(evaluationApi as never, persistenceApi as never),
  };
}

function executionRecord(status: BorrowerExecutionRecord['status']): BorrowerExecutionRecord {
  return {
    rule: 'SALARIED',
    loanId: borrower.loanId,
    borrowerName: borrower.name,
    status,
    investmentAmount: 250,
  };
}

function lender(walletAmount: number): Lender {
  return {
    lenderId: 'OFFLINE-LENDER',
    name: 'Offline Simulation Lender',
    walletAmount,
    username: 'offline-only',
    mobileNumber: '0000000000',
    lendingRules: ['SALARIED'],
    active: true,
  };
}

test.describe('cross-repository offline lending lifecycle', () => {
  test('success: borrower -> risk decision -> reservation -> confirmed ledger state', async () => {
    const services = createServices();
    const evaluation = await services.borrowers.evaluate('OFFLINE-SESSION', 'SALARIED', borrower);
    expect(evaluation.decision).toBe('INVEST');
    expect(services.ledger.borrowerWrites).toHaveLength(1);
    expect(services.ledger.evaluationWrites).toHaveLength(1);

    const wallet = new InvestmentService(lender(1000));
    wallet.refreshWalletBalance(900);
    wallet.validateInvestmentAmount(evaluation.investmentAmount);
    wallet.reserveForLoan(evaluation.loanId, evaluation.investmentAmount);
    await services.persistence.recordInitiatedInvestments('OFFLINE-SESSION', [executionRecord('SELECTED')]);
    await services.persistence.recordFinalizedInvestments('OFFLINE-SESSION', [executionRecord('FINALIZED')]);

    expect(services.ledger.entries.get('OFFLINE-SESSION:LC-LOAN-1001')?.status).toBe('SUCCESS');
    expect(wallet.remainingWallet).toBe(650);
  });

  test('duplicate cards with the same stable loan ID cannot reserve twice', () => {
    const wallet = new InvestmentService(lender(1000));
    wallet.reserveForLoan('LC-LOAN-1001', 250);
    expect(() => wallet.reserveForLoan('LC-LOAN-1001', 250)).toThrow(/Duplicate loan reservation blocked/);
    expect(wallet.investedAmount).toBe(250);
  });

  test('fresh wallet below the proposed amount fails closed', () => {
    const wallet = new InvestmentService(lender(5000));
    wallet.refreshWalletBalance(200);
    expect(wallet.canFundAnotherInvestment()).toBe(false);
    expect(() => wallet.validateInvestmentAmount(250)).toThrow(/Wallet protection/);
    expect(wallet.investedAmount).toBe(0);
  });

  test('risk-engine failure creates no investment reservation', async () => {
    const services = createServices(true);
    await expect(services.borrowers.evaluate('OFFLINE-SESSION', 'SALARIED', borrower))
      .rejects.toThrow(/Simulated risk-engine timeout/);
    expect(services.ledger.entries.size).toBe(0);
  });

  test('ambiguous browser outcome is UNKNOWN and cannot be blindly retried', async () => {
    const services = createServices();
    await services.persistence.recordUnknownInvestments('OFFLINE-SESSION', [executionRecord('SELECTED')]);
    expect(services.ledger.entries.get('OFFLINE-SESSION:LC-LOAN-1001')?.status).toBe('UNKNOWN');
    await expect(services.persistence.recordInitiatedInvestments(
      'OFFLINE-SESSION',
      [executionRecord('SELECTED')],
    )).rejects.toThrow(/blind retry blocked/);
    expect(services.ledger.entries.get('OFFLINE-SESSION:LC-LOAN-1001')?.status).toBe('UNKNOWN');
  });

  test('ambiguous NPA identity blocks automatic matching', () => {
    const match = matchNpaBorrower('Offline Test Borrower', [
      { id: 1, borrowerName: 'Offline Test Borrower', normalizedName: 'offline test borrower', hitCount: 0 },
      { id: 2, borrowerName: 'OFFLINE TEST BORROWER', normalizedName: 'offline test borrower', hitCount: 0 },
    ]);
    expect(match.kind).toBe('AMBIGUOUS');
  });
});
