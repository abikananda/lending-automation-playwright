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


test('reads the balance from the supplied LenDenClub wallet DOM structure', async ({ page }) => {
  await page.setContent(`
    <div class="MuiBox-root css-agvjgr">
      <div class="MuiBox-root css-plzob1">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M0 0h24v24H0z"></path></svg>
        <span class="MuiBox-root css-9lsxhx">₹3,250.50</span>
      </div>
      <a class="MuiBox-root css-dia4wm" href="/more"><img alt="Profile" /></a>
    </div>
  `);
  const ui = new ManualLendingPage(page);
  expect(await ui.readFreshWalletBalance("div.MuiBox-root:has(> div.MuiBox-root > svg[viewBox=\"0 0 24 24\"]) > div.MuiBox-root > span.MuiBox-root")).toBe(3_250.5);
});

test('fails closed if the wallet selector matches more than one element', async ({ page }) => {
  await page.setContent(`
    <div class="MuiBox-root"><div class="MuiBox-root"><svg viewBox="0 0 24 24"></svg><span>₹100</span></div></div>
    <div class="MuiBox-root"><div class="MuiBox-root"><svg viewBox="0 0 24 24"></svg><span>₹200</span></div></div>
  `);
  const ui = new ManualLendingPage(page);
  await expect(ui.readFreshWalletBalance("div.MuiBox-root:has(> div.MuiBox-root > svg[viewBox=\"0 0 24 24\"]) > div.MuiBox-root > span.MuiBox-root"))
    .rejects.toThrow('must match exactly one element');
});
