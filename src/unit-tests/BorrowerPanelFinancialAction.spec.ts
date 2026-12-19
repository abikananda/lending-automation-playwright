import { expect, test } from '@playwright/test';
import { BorrowerPanel, UncertainFinancialActionError } from '../pages/BorrowerPanel';

test.describe('BorrowerPanel financial action safety', () => {
  test('Add Loan clicks once and accepts a confirmed disabled state', async ({ page }) => {
    await page.setContent(`
      <div class="sc-dtBdUo hHvdph">
        <button id="add-loan" type="button" onclick="
          this.dataset.clicks = String(Number(this.dataset.clicks || '0') + 1);
          this.disabled = true;
        ">Add Loan</button>
      </div>
    `);

    await new BorrowerPanel(page).addLoan();

    await expect(page.locator('#add-loan')).toBeDisabled();
    await expect(page.locator('#add-loan')).toHaveAttribute('data-clicks', '1');
  });

  test('unconfirmed Add Loan click is classified as financially uncertain and is never retried', async ({ page }) => {
    await page.setContent(`
      <div class="sc-dtBdUo hHvdph">
        <button id="add-loan" type="button" onclick="
          this.dataset.clicks = String(Number(this.dataset.clicks || '0') + 1);
        ">Add Loan</button>
      </div>
    `);

    const action = new BorrowerPanel(page).addLoan();

    await expect(action).rejects.toBeInstanceOf(UncertainFinancialActionError);
    await expect(page.locator('#add-loan')).toHaveAttribute('data-clicks', '1');
    await expect(page.locator('#add-loan')).toBeEnabled();
  });
});
