import { expect, test } from '@playwright/test';
import type { Lender } from '../models/LenderData';
import { InvestmentService } from '../services/InvestmentService';

const lender: Lender = {
  lenderId: 'LENDER-TEST',
  name: 'Offline Safety Test',
  walletAmount: 5_000,
  username: 'offline-test',
  mobileNumber: '9999999999',
  lendingRules: [],
  active: true,
};

test.describe('financial safety: stable loan reservations', () => {
  test('reserves a loan once using its stable loan ID', () => {
    const service = new InvestmentService(lender);
    service.reserveForLoan('LC-LOAN-1001', 1_000);

    expect(service.investedAmount).toBe(1_000);
    expect(service.remainingWallet).toBe(4_000);
    expect(() => service.reserveForLoan('LC-LOAN-1001', 1_000))
      .toThrow('Duplicate loan reservation blocked');
    expect(service.investedAmount).toBe(1_000);
  });

  test('does not reserve a missing loan ID', () => {
    const service = new InvestmentService(lender);
    expect(() => service.reserveForLoan('  ', 250))
      .toThrow('Missing stable loan ID');
    expect(service.investedAmount).toBe(0);
  });

  test('does not consume a reservation when wallet validation fails', () => {
    const service = new InvestmentService(lender);
    expect(() => service.reserveForLoan('LC-LOAN-1002', 5_001))
      .toThrow('Wallet protection');
    expect(service.investedAmount).toBe(0);
    expect(service.remainingWallet).toBe(5_000);
  });
});
