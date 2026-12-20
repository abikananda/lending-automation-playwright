import { expect, type Locator, type Page } from '@playwright/test';
import { ApiError } from '../api/BaseApiClient';
import { EvaluationApiClient } from '../api/EvaluationApiClient';
import { HealthApiClient } from '../api/HealthApiClient';
import { LenderApiClient } from '../api/LenderApiClient';
import { NpaBorrowerApiClient } from '../api/NpaBorrowerApiClient';
import { PersistenceApiClient } from '../api/PersistenceApiClient';
import { config } from '../config/Config';
import type { Borrower } from '../models/Borrower';
import type { EvaluationResponse } from '../models/EvaluationResponse';
import type { BorrowerExecutionRecord, ExecutionReport } from '../models/ExecutionReport';
import { matchNpaBorrower } from './NpaBorrowerMatcher';
import { BorrowerPanel, UncertainFinancialActionError } from '../pages/BorrowerPanel';
import { ManualLendingPage } from '../pages/ManualLendingPage';
import { captureFailure } from '../utils/ScreenshotUtils';
import { logger } from '../utils/Logger';
import { BorrowerService } from './BorrowerService';
import { InvestmentService } from './InvestmentService';
import { LendingRuleService } from './LendingRuleService';
import { PersistenceService } from './PersistenceService';

class UncertainFinancialStateError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'UncertainFinancialStateError';
  }
}

interface VisibleBorrowerCard {
  index: number;
  name: string;
  card: Locator;
}

export class LendingWorkflowService {
  private static readonly RULE_TRAVERSAL_TIMEOUT_MS = 15 * 60 * 1000;

  private readonly healthApi = new HealthApiClient();
  private readonly lenderApi = new LenderApiClient();
  private readonly evaluationApi = new EvaluationApiClient();
  private readonly npaBorrowerApi = new NpaBorrowerApiClient();
  private readonly persistenceApi = new PersistenceApiClient();
  private readonly ruleService = new LendingRuleService();
  private readonly persistenceService = new PersistenceService(this.persistenceApi);

  constructor(private readonly page: Page) {}

  async execute(): Promise<void> {
    logger.info('Starting lending workflow');
    await this.healthApi.assertHealthy();

    const lenderData = await this.lenderApi.getLenderData();
    if (!lenderData.lender.active) throw new Error('Lender is inactive; stopping workflow');

    logger.info(`Session: ${lenderData.sessionId}`);
    logger.info(`Lender: ${lenderData.lender.name}`);
    logger.info(`Wallet: ₹${lenderData.lender.walletAmount}`);
    logger.info(`Rules: ${JSON.stringify(lenderData.lender.lendingRules)}`);
    await this.persistenceService.session(lenderData);

    const npaBorrowers = await this.npaBorrowerApi.getActiveBorrowers();
    logger.info(`Loaded ${npaBorrowers.length} active NPA borrower(s) for this run`);

    await this.ensureReusableAuthenticatedSession();

    const investment = new InvestmentService(lenderData.lender);
    const borrowerService = new BorrowerService(this.evaluationApi, this.persistenceApi);
    const ui = new ManualLendingPage(this.page);
    // The API wallet amount may be stale. Require a fresh, visible platform balance before any loan selection.
    investment.refreshWalletBalance(await ui.readFreshWalletBalance(config.walletBalanceSelector));
    const records: BorrowerExecutionRecord[] = [];
    const errors: string[] = [];
    const selectedLoanIds = new Set<string>();
    let evaluated = 0;
    let invested = 0;
    let skipped = 0;
    let failed = 0;
    let totalBorrowers = 0;
    let stopScrapingForLowWallet = false;

    const rules = this.ruleService.getRuleOrder(lenderData.lender.lendingRules);

    for (const rule of rules) {
      if (!investment.canFundAnotherInvestment()) {
        logger.info(
          `Stopping borrower scraping before rule ${rule}: remaining wallet ₹${investment.remainingWallet} is below minimum investment ₹${InvestmentService.MINIMUM_INVESTMENT_AMOUNT}`,
        );
        break;
      }

      try {
        const ruleStartedAt = Date.now();
        logger.info(
          `Starting rule: ${rule} with traversal budget ${LendingWorkflowService.RULE_TRAVERSAL_TIMEOUT_MS / 60_000} minute(s)`,
        );
        let ruleInvested = 0;
        let ruleBorrowerFailures = 0;
        let ruleInvestmentAmount: number | undefined;
        let ruleParsedBorrowers = 0;

        await ui.openLoanListForRule(rule);
        await ui.applyFiltersAndSort(this.ruleService.getUiOptions(rule));

        const processedCardIndexes = new Set<number>();
        const processedLoanIds = new Set<string>();
        const maxConsecutiveNoNewBorrowers = 5;
        let consecutiveNoNewBorrowers = 0;
        let traversalPass = 0;

        while (consecutiveNoNewBorrowers < maxConsecutiveNoNewBorrowers) {
          if (!investment.canFundAnotherInvestment()) {
            stopScrapingForLowWallet = true;
            logger.info(
              `Stopping borrower scraping for ${rule}: remaining wallet ₹${investment.remainingWallet} is below minimum investment ₹${InvestmentService.MINIMUM_INVESTMENT_AMOUNT}; finalizing already selected loans`,
            );
            break;
          }

          if (Date.now() - ruleStartedAt >= LendingWorkflowService.RULE_TRAVERSAL_TIMEOUT_MS) {
            logger.info(
              `Rule ${rule} reached the 15-minute traversal limit after ${processedCardIndexes.size} borrower card(s); stopping scan and finalizing selected loans`,
            );
            break;
          }

          traversalPass += 1;
          this.throwIfBrowserClosed();

          const visibleBorrower = await this.getNextVisibleBorrowerCard(ui, processedCardIndexes);

          if (!visibleBorrower) {
            consecutiveNoNewBorrowers += 1;
            logger.info(
              `No new rendered borrowers for ${rule} on traversal ${traversalPass} (${consecutiveNoNewBorrowers}/${maxConsecutiveNoNewBorrowers})`,
            );

            if (consecutiveNoNewBorrowers < maxConsecutiveNoNewBorrowers) {
              this.throwIfBrowserClosed();
              await ui.scrollToLoadMoreCards();
            }
            continue;
          }

          consecutiveNoNewBorrowers = 0;
          processedCardIndexes.add(visibleBorrower.index);
          const borrowerName = visibleBorrower.name;
          logger.debug(
            `Processing currently rendered borrower for ${rule} on traversal ${traversalPass}: ${borrowerName} cardIndex=${visibleBorrower.index}`,
          );

          let panel;
          let borrower: Borrower | undefined;
          let evaluation: EvaluationResponse | undefined;
          try {
            this.throwIfBrowserClosed();
            panel = await this.openBorrowerCard(visibleBorrower.card);
            borrower = await panel.extractBorrower();
            borrower.repeated = this.ruleService.getUiOptions(rule).repeated;
            ruleParsedBorrowers += 1;
            logger.info(
              `Borrower ${ruleParsedBorrowers} fetched data for ${rule}: ${borrower.name} (${borrower.loanId})`,
            );

            if (processedLoanIds.has(borrower.loanId)) {
              skipped += 1;
              const reason = 'Loan ID already processed in this rule; duplicate evaluation prevented';
              logger.warn(`Skipping repeated loanId=${borrower.loanId} rule=${rule}`);
              records.push({ rule, loanId: borrower.loanId, borrowerName: borrower.name, status: 'SKIPPED', reason });
              await panel.close();
              continue;
            }
            processedLoanIds.add(borrower.loanId);

            if (selectedLoanIds.has(borrower.loanId)) {
              skipped += 1;
              const reason = 'Loan already selected earlier in this workflow; duplicate approval prevented';
              logger.warn(`Skipping previously selected loanId=${borrower.loanId} rule=${rule}`);
              records.push({ rule, loanId: borrower.loanId, borrowerName: borrower.name, status: 'SKIPPED', reason });
              await panel.close();
              continue;
            }

            evaluation = await borrowerService.evaluate(lenderData.sessionId, rule, borrower);
            this.validateEvaluationIdentity(evaluation, borrower, lenderData.sessionId, rule);
            evaluated += 1;

            if (evaluation.decision === null || evaluation.decision.toUpperCase() !== 'INVEST') {
              skipped += 1;
              records.push({
                rule,
                loanId: borrower.loanId,
                borrowerName: borrower.name,
                status: 'SKIPPED',
                reason: evaluation.reason ?? 'Evaluation did not select borrower for investment',
                evaluation,
              });
              await panel.close();
              continue;
            }

            const npaMatch = matchNpaBorrower(borrower.name, npaBorrowers);
            if (npaMatch.kind !== 'NONE') {
              skipped += 1;
              const reason = npaMatch.kind === 'MATCH'
                ? `NPA borrower matched; investment blocked (NPA id=${npaMatch.borrower.id})`
                : `Ambiguous NPA identity; investment blocked for manual review (NPA ids=${npaMatch.borrowers.map((item) => item.id).join(',')})`;
              logger.warn(
                `NPA BLOCK borrower=${borrower.name} loanId=${borrower.loanId} match=${npaMatch.kind}`,
              );
              if (npaMatch.kind === 'MATCH') {
                try {
                  await this.npaBorrowerApi.recordHit(npaMatch.borrower.id, lenderData.sessionId, borrower.loanId);
                } catch (error) {
                  logger.error(
                    `NPA borrower was blocked but hit-count update failed npaId=${npaMatch.borrower.id} loanId=${borrower.loanId}: ${error instanceof Error ? error.message : String(error)}`,
                  );
                }
              }
              records.push({
                rule,
                loanId: borrower.loanId,
                borrowerName: borrower.name,
                status: 'SKIPPED',
                reason,
                evaluation,
              });
              await panel.close();
              continue;
            }

            if (ruleInvestmentAmount !== undefined && ruleInvestmentAmount !== evaluation.investmentAmount) {
              throw new Error(
                `Inconsistent investment amount for rule ${rule}: expected ₹${ruleInvestmentAmount}, got ₹${evaluation.investmentAmount} for loan ${borrower.loanId}`,
              );
            }

            // Re-read the live balance immediately before every financial Add Loan action.
            investment.refreshWalletBalance(await ui.readFreshWalletBalance(config.walletBalanceSelector));
            investment.validateInvestmentAmount(evaluation.investmentAmount);
            await panel.addLoan();

            if (ruleInvestmentAmount === undefined) {
              ruleInvestmentAmount = evaluation.investmentAmount;
              logger.info(`Rule ${rule} investment amount established at ₹${ruleInvestmentAmount}`);
            }

            investment.reserveForLoan(borrower.loanId, evaluation.investmentAmount);
            selectedLoanIds.add(borrower.loanId);
            invested += 1;
            ruleInvested += 1;
            const selectedLoanId = borrower.loanId;
            records.push({
              rule,
              loanId: borrower.loanId,
              borrowerName: borrower.name,
              status: 'SELECTED',
              evaluation,
              investmentAmount: evaluation.investmentAmount,
            });
            try {
              await this.persistenceService.recordInitiatedInvestments(
                lenderData.sessionId,
                records.filter((record) => record.rule === rule && record.loanId === selectedLoanId),
              );
            } catch (error) {
              let unknownPersistenceFailure: string | undefined;
              try {
                await this.persistenceService.recordUnknownInvestments(
                  lenderData.sessionId,
                  records.filter((record) => record.rule === rule && record.loanId === borrower.loanId),
                );
              } catch (unknownError) {
                unknownPersistenceFailure = unknownError instanceof Error ? unknownError.message : String(unknownError);
                logger.error(`Could not persist UNKNOWN fallback for selected loan ${selectedLoanId}: ${unknownPersistenceFailure}`);
              }
              throw new UncertainFinancialStateError(
                `Loan ${borrower.loanId} was selected in LenDenClub but its INITIATED reservation could not be confirmed. Stop and reconcile before another run: ${error instanceof Error ? error.message : String(error)}${unknownPersistenceFailure ? `. UNKNOWN fallback persistence also failed: ${unknownPersistenceFailure}` : '. UNKNOWN fallback was recorded for reconciliation.'}`,
                { cause: error },
              );
            }
            await panel.close();

            if (!investment.canFundAnotherInvestment()) {
              stopScrapingForLowWallet = true;
              logger.info(
                `Remaining wallet ₹${investment.remainingWallet} cannot fund another minimum ₹${InvestmentService.MINIMUM_INVESTMENT_AMOUNT} investment; stopping borrower scraping after ${borrower.loanId}`,
              );
              break;
            }
          } catch (error) {
            if (error instanceof UncertainFinancialStateError) throw error;
            if (error instanceof UncertainFinancialActionError) {
              if (!borrower || !evaluation) {
                throw new UncertainFinancialStateError(
                  'Add Loan outcome is uncertain but borrower identity or approved amount is unavailable. Stop and reconcile the LenDenClub page before another run.',
                  { cause: error },
                );
              }
              const uncertainRecord: BorrowerExecutionRecord = {
                rule,
                loanId: borrower.loanId,
                borrowerName: borrower.name,
                status: 'SELECTED',
                evaluation,
                investmentAmount: evaluation.investmentAmount,
              };
              records.push(uncertainRecord);
              let persistenceFailure: string | undefined;
              try {
                await this.persistenceService.recordUnknownInvestments(lenderData.sessionId, [uncertainRecord]);
              } catch (persistError) {
                persistenceFailure = persistError instanceof Error ? persistError.message : String(persistError);
                logger.error(`Could not persist UNKNOWN after uncertain Add Loan action loanId=${borrower.loanId}: ${persistenceFailure}`);
              }
              throw new UncertainFinancialStateError(
                `Financially uncertain Add Loan action for borrower ${borrowerName} in rule ${rule}. Workflow stopped; reconcile the LenDenClub selection before another run.${persistenceFailure ? ` UNKNOWN persistence also failed: ${persistenceFailure}` : ' The loan was recorded as UNKNOWN for reconciliation.'}`,
                { cause: error },
              );
            }
            if (this.isFatalBrowserError(error)) throw error;

            if (this.isRuleEvaluationFailure(error)) {
              skipped += 1;
              const reason = this.ruleEvaluationFailureReason(error);
              records.push({ rule, borrowerName, status: 'SKIPPED', reason });
              logger.warn(`Skipping borrower after backend rule failure: ${borrowerName}: ${reason}`);
              if (panel) await panel.close().catch(() => undefined);
              continue;
            }

            failed += 1;
            ruleBorrowerFailures += 1;
            const reason = error instanceof Error ? error.message : String(error);
            errors.push(`${rule}/${borrowerName}: ${reason}`);
            records.push({ rule, borrowerName, status: 'FAILED', reason });
            logger.error(`Borrower failed: ${borrowerName}: ${reason}`);
            if (panel) await panel.close().catch(() => undefined);
          }
        }

        totalBorrowers += processedCardIndexes.size;
        logger.info(
          `Finished parsing borrowers for ${rule}: ${ruleParsedBorrowers} borrower(s) fetched successfully from ${processedCardIndexes.size} discovered borrower card(s)`,
        );

        if (ruleBorrowerFailures > 0) {
          logger.error(`Rule ${rule} completed with ${ruleBorrowerFailures} borrower failure(s)`);
          await captureFailure(this.page, `rule-${rule}-borrowers`);
        }

        if (ruleInvested > 0) {
          if (ruleInvestmentAmount === undefined) {
            throw new Error(`Missing investment amount for rule ${rule} despite ${ruleInvested} selected loan(s)`);
          }
          this.throwIfBrowserClosed();
          await ui.setInvestmentAmount(ruleInvestmentAmount);
          try {
            // Continue commits the selected loans. Treat both a click failure and a
            // missing success confirmation as uncertain because the platform may have
            // accepted the financial action before the browser reported an error.
            await ui.clickContinue();
            await ui.validateSuccess();
          } catch (error) {
            const selectedForRule = records.filter((record) => record.rule === rule && record.status === 'SELECTED');
            let persistenceFailure: string | undefined;
            try {
              await this.persistenceService.recordUnknownInvestments(lenderData.sessionId, selectedForRule);
            } catch (persistError) {
              persistenceFailure = persistError instanceof Error ? persistError.message : String(persistError);
              logger.error(`Unable to persist UNKNOWN investment outcome for rule ${rule}: ${persistenceFailure}`);
            }
            throw new UncertainFinancialStateError(
              `Continue was invoked for rule ${rule}, but the final lending outcome could not be confirmed. Workflow stopped; reconcile the LenDenClub transaction before another run.${persistenceFailure ? ` UNKNOWN status persistence also failed: ${persistenceFailure}` : ' Ambiguous investments were recorded as UNKNOWN for reconciliation.'}`,
              { cause: error },
            );
          }
          for (const record of records) {
            if (record.rule === rule && record.status === 'SELECTED') record.status = 'FINALIZED';
          }
          logger.info(`Rule ${rule} finalized successfully`);
          try {
            await this.persistenceService.recordFinalizedInvestments(
              lenderData.sessionId,
              records.filter((record) => record.rule === rule && record.status === 'FINALIZED'),
            );
          } catch (error) {
            throw new UncertainFinancialStateError(
              `Rule ${rule} succeeded on the platform, but its investment status could not be fully recorded. Stop and reconcile before another run.`,
              { cause: error },
            );
          }
          await ui.goDashboard();
        }

        if (stopScrapingForLowWallet) {
          logger.info(
            `Stopping remaining lending rules because remaining wallet ₹${investment.remainingWallet} is below minimum investment ₹${InvestmentService.MINIMUM_INVESTMENT_AMOUNT}`,
          );
          break;
        }
      } catch (error) {
        if (this.isFatalBrowserError(error)) {
          logger.error(
            `Fatal browser failure during rule ${rule}; workflow aborted and backend session will not be marked COMPLETED: ${error instanceof Error ? error.message : String(error)}`,
          );
          throw error;
        }

        const reason = error instanceof Error ? error.message : String(error);
        errors.push(`${rule}: ${reason}`);
        failed += 1;
        logger.error(`Rule ${rule} failed: ${reason}`);
        await captureFailure(this.page, `rule-${rule}`);
        if (error instanceof UncertainFinancialStateError) throw error;
        try {
          await ui.closeOpenModalIfPresent();
        } catch (cleanupError) {
          logger.warn(
            `UI cleanup failed after rule ${rule}: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`,
          );
        }
      }
    }

    const report: ExecutionReport = {
      sessionId: lenderData.sessionId,
      lenderId: lenderData.lender.lenderId,
      lenderName: lenderData.lender.name,
      initialWallet: lenderData.lender.walletAmount,
      finalWallet: investment.remainingWallet,
      totalBorrowers,
      evaluatedBorrowers: evaluated,
      investedBorrowers: invested,
      skippedBorrowers: skipped,
      failedBorrowers: failed,
      totalInvestment: investment.investedAmount,
      records,
      errors,
    };

    await this.persistenceService.result(report);

    try {
      await this.lenderApi.completeSession(lenderData.sessionId);
    } catch (error) {
      logger.error(
        `Workflow finished but backend session completion failed for ${lenderData.sessionId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    logger.info(`Workflow complete. Total investment: ₹${report.totalInvestment}`);
  }

  private async getNextVisibleBorrowerCard(
    ui: ManualLendingPage,
    processedCardIndexes: Set<number>,
  ): Promise<VisibleBorrowerCard | undefined> {
    const cards = await ui.getCardLocator();
    const summaries = await cards.evaluateAll((elements) =>
      elements.map((element, index) => {
        const htmlElement = element as HTMLElement;
        if (htmlElement.getClientRects().length === 0) return null;

        const paragraphs = Array.from(element.querySelectorAll('p')).map((paragraph) =>
          (paragraph.textContent ?? '').trim(),
        );
        const name = (
          element.querySelector('div.css-69i1ev p.MuiTypography-root')?.textContent ?? paragraphs[0] ?? ''
        ).trim();

        return { index, name };
      }),
    );

    for (const summary of summaries) {
      if (!summary?.name || processedCardIndexes.has(summary.index)) continue;

      return {
        index: summary.index,
        name: summary.name,
        card: cards.nth(summary.index),
      };
    }

    return undefined;
  }

  private async openBorrowerCard(card: Locator): Promise<BorrowerPanel> {
    await expect(card).toBeVisible({ timeout: 5_000 });
    const arrow = card.locator("div[aria-label='View borrower details']");
    await arrow.scrollIntoViewIfNeeded();
    await arrow.click({ force: true });
    const panel = new BorrowerPanel(this.page);
    await panel.waitForOpen();
    return panel;
  }

  private throwIfBrowserClosed(): void {
    if (this.page.isClosed()) {
      throw new Error('Playwright page is closed; aborting lending workflow');
    }
  }

  private isFatalBrowserError(error: unknown): boolean {
    if (this.page.isClosed()) return true;
    const message = error instanceof Error ? error.message : String(error);
    return /target page, context or browser has been closed|test timeout of \d+ms exceeded|playwright page is closed/i.test(
      message,
    );
  }

  private async ensureReusableAuthenticatedSession(): Promise<void> {
    await this.page.goto(`${config.lendenClubUrl}/manual-lending`, { waitUntil: 'domcontentloaded' });
    const currentUrl = this.page.url();
    const redirectedToLogin = /\/login(?:[/?#]|$)/i.test(currentUrl);
    const loginUiVisible = await this.page
      .locator('#otp, input[type="tel"]')
      .first()
      .isVisible()
      .catch(() => false);

    if (redirectedToLogin || loginUiVisible) {
      throw new Error(
        `Saved LenDenClub session for username ${config.username} is missing or expired. Run: $env:LENDER_USERNAME='${config.username}'; npm run auth`,
      );
    }

    logger.info(`Reused saved LenDenClub authenticated session for username=${config.username}`);
  }

  private isRuleEvaluationFailure(error: unknown): error is ApiError {
    if (
      !(error instanceof ApiError) ||
      error.status !== 422 ||
      typeof error.responseBody !== 'object' ||
      error.responseBody === null
    ) {
      return false;
    }
    return (error.responseBody as { error?: unknown }).error === 'RULE_EVALUATION_FAILED';
  }

  private ruleEvaluationFailureReason(error: ApiError): string {
    if (typeof error.responseBody === 'object' && error.responseBody !== null) {
      const body = error.responseBody as { message?: unknown; correlationId?: unknown };
      const message = typeof body.message === 'string' ? body.message : error.message;
      const correlationId = typeof body.correlationId === 'string' ? ` correlationId=${body.correlationId}` : '';
      return `${message}${correlationId}`;
    }
    return error.message;
  }

  private validateEvaluationIdentity(
    evaluation: EvaluationResponse,
    borrower: Borrower,
    sessionId: string,
    rule: string,
  ): void {
    if (evaluation.loanId.trim() !== borrower.loanId.trim()) {
      throw new Error(`Evaluation loan mismatch: expected ${borrower.loanId}, got ${evaluation.loanId}`);
    }
    if (evaluation.sessionId.trim() !== sessionId.trim()) {
      throw new Error(`Evaluation session mismatch: expected ${sessionId}, got ${evaluation.sessionId}`);
    }
    if (evaluation.rule !== null && evaluation.rule.trim().toUpperCase() !== rule.trim().toUpperCase()) {
      throw new Error(`Evaluation rule mismatch: expected ${rule}, got ${evaluation.rule}`);
    }
  }
}
