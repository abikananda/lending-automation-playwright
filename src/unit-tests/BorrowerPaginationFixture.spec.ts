import { expect, test } from '@playwright/test';
import { ManualLendingPage } from '../pages/ManualLendingPage';

const card = (name: string) => `
  <div class="MuiBox-root css-79elbk">
    <div class="css-69i1ev"><p class="MuiTypography-root">${name}</p></div>
    <div aria-label="View borrower details"></div>
  </div>`;

test.describe('borrower extraction and pagination fixtures', () => {
  test('extracts borrower names from supported fixture selectors and ignores blank cards', async ({ page }) => {
    await page.setContent(`
      ${card('Jane Doe')}
      <div class="MuiBox-root css-79elbk"><span data-testid="borrower-name">Alex Kumar</span></div>
      <div class="MuiBox-root css-79elbk"><span data-testid="borrower-name"> </span></div>
    `);
    const lendingPage = new ManualLendingPage(page);
    await expect.poll(async () => lendingPage.getVisibleBorrowers()).toEqual([
      { name: 'Jane Doe' }, { name: 'Alex Kumar' },
    ]);
  });

  test('loads newly appended borrower cards and deduplicates repeated cards', async ({ page }) => {
    await page.setContent(`
      <div id="borrowers">${card('Jane Doe')}</div>
      <div style="height: 3000px"></div>
      <script>
        let loaded = false;
        window.addEventListener('wheel', () => {
          if (loaded) return;
          loaded = true;
          document.querySelector('#borrowers').insertAdjacentHTML('beforeend',
            ${JSON.stringify(card('Alex Kumar') + card('Jane Doe'))});
        });
      </script>
    `);
    const lendingPage = new ManualLendingPage(page);
    const borrowers = await lendingPage.getBorrowers({ maxScrollAttempts: 4, maxConsecutiveNoGrowth: 2, growthTimeoutMs: 300 });
    expect(borrowers).toEqual([{ name: 'Jane Doe' }, { name: 'Alex Kumar' }]);
  });

  test('stops after the configured number of no-growth pagination attempts', async ({ page }) => {
    await page.setContent(card('Jane Doe'));
    const lendingPage = new ManualLendingPage(page);
    const borrowers = await lendingPage.getBorrowers({ maxScrollAttempts: 5, maxConsecutiveNoGrowth: 2, growthTimeoutMs: 50 });
    expect(borrowers).toEqual([{ name: 'Jane Doe' }]);
  });
});
