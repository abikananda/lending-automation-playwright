# Fresh wallet verification setup

The automation now refuses to select a loan unless it can read a fresh, visible LenDenClub wallet balance.

Before enabling a lending run:

1. Sign in to LenDenClub manually with the normal lender account.
2. Inspect the authenticated page DOM and identify the exact stable element that displays the *available wallet balance* (not total deposits, portfolio value, or a stale lender configuration field).
3. The current default selector, derived from the supplied wallet HTML, is:

   ```css
   div.MuiBox-root:has(> div.MuiBox-root > svg[viewBox="0 0 24 24"]) > div.MuiBox-root > span.MuiBox-root
   ```

   It anchors the balance span to the wallet-icon container and deliberately avoids the generated `css-*` class hash. You can override it with `WALLET_BALANCE_SELECTOR` if the authenticated UI markup changes. The reader requires exactly one visible match.
4. Run the offline Playwright fixture tests. These tests validate currency parsing and fail-closed behavior without connecting to LenDenClub.
5. In a separate non-financial read-only verification, confirm that the configured selector resolves to the actual available balance in the current site UI before authorizing any lending.

The workflow compares the live value with the configured API wallet ceiling and only lowers the ceiling. It re-reads the value immediately before each Add Loan click. A missing selector, hidden element, or unparseable balance aborts the workflow.

Do not guess a selector or substitute a card's displayed loan amount. If the LenDenClub UI changes its markup, update the selector only after re-verifying the actual available-balance element.
