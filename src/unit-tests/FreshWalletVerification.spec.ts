import { expect, test } from '@playwright/test';
import type { Lender } from '../models/LenderData';
import { ManualLendingPage } from '../pages/ManualLendingPage';
import { InvestmentService } from '../services/InvestmentService';

const lender: Lender = {
  lenderId: 'LENDER-TEST',
  name: 'Offline Wallet Test',
  walletAmount: 5_000,
  username: 'offline-test',
  mobileNumber: '9999999999',
  lendingRules: [],
  active: true,
};

test.describe('fresh wallet verification (offline DOM fixtures)', () => {
  test('parses the visible platform balance and applies it as a conservative ceiling', async ({ page }) => {
    await page.setContent('<div data-testid="wallet-balance">Available balance: ₹ 3,250.50</div>');
    const ui = new ManualLendingPage(page);
    const investment = new InvestmentService(lender);

    investment.refreshWalletBalance(await ui.readFreshWalletBalance('[data-testid="wallet-balance"]'));

    expect(investment.remainingWallet).toBe(3_250.5);
  });

  test('does not increase the configured wallet ceiling from a larger UI value', async ({ page }) => {
    await page.setContent('<div data-testid="wallet-balance">INR 8,000.00</div>');
    const ui = new ManualLendingPage(page);
    const investment = new InvestmentService(lender);

    investment.refreshWalletBalance(await ui.readFreshWalletBalance('[data-testid="wallet-balance"]'));

    expect(investment.remainingWallet).toBe(5_000);
  });

  test('fails closed when the wallet selector is not configured', async ({ page }) => {
    const ui = new ManualLendingPage(page);
    await expect(ui.readFreshWalletBalance('')).rejects.toThrow('WALLET_BALANCE_SELECTOR');
  });

  test('fails closed when the wallet value cannot be parsed', async ({ page }) => {
    await page.setContent('<div data-testid="wallet-balance">Balance unavailable</div>');
    const ui = new ManualLendingPage(page);
    await expect(ui.readFreshWalletBalance('[data-testid="wallet-balance"]'))
      .rejects.toThrow('Could not uniquely parse fresh LenDenClub wallet balance');
  });
});


  test('fails closed when the selected element contains multiple numeric values', async ({ page }) => {
    await page.setContent('<div data-testid="wallet-balance">Wallet 3,250.00 of 5,000.00</div>');
    const ui = new ManualLendingPage(page);
    await expect(ui.readFreshWalletBalance('[data-testid="wallet-balance"]'))
      .rejects.toThrow('Could not uniquely parse fresh LenDenClub wallet balance');
  });
