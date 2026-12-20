import type { Lender } from '../models/LenderData';
import { logger } from '../utils/Logger';

export class InvestmentService {
  static readonly MINIMUM_INVESTMENT_AMOUNT = 250;

  private totalInvestment = 0;
  private verifiedWalletAmount: number;
  private readonly reservedLoanIds = new Set<string>();

  constructor(private readonly lender: Lender) {
    this.verifiedWalletAmount = lender.walletAmount;
    if (!Number.isFinite(lender.walletAmount) || lender.walletAmount < 0) {
      throw new Error('Configured wallet amount is invalid; refusing lending workflow');
    }
  }

  /** Never increase the configured wallet ceiling from a UI observation; only lower it. */
  refreshWalletBalance(freshBalance: number): void {
    if (!Number.isFinite(freshBalance) || freshBalance < 0) {
      throw new Error('Fresh wallet balance is invalid; refusing lending workflow');
    }
    this.verifiedWalletAmount = Math.min(this.verifiedWalletAmount, freshBalance);
    logger.info(`Wallet ceiling refreshed conservatively: ₹${this.verifiedWalletAmount}`);
  }

  get remainingWallet(): number {
    return this.verifiedWalletAmount - this.totalInvestment;
  }

  get investedAmount(): number {
    return this.totalInvestment;
  }

  canFundAnotherInvestment(): boolean {
    return this.remainingWallet >= InvestmentService.MINIMUM_INVESTMENT_AMOUNT;
  }

  validateInvestmentAmount(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) throw new Error(`Invalid investment amount: ${amount}`);
    if (amount > this.remainingWallet) {
      throw new Error(`Wallet protection: ${amount} > remaining wallet ${this.remainingWallet}`);
    }
  }

  reserveAfterSuccessfulAddLoan(amount: number): void {
    this.validateInvestmentAmount(amount);
    this.totalInvestment += amount;
    logger.info(`Investment reserved: ₹${amount}; remaining wallet: ₹${this.remainingWallet}`);
  }

  /** Reserve a loan once per run. Loan identity is the idempotency key, not the borrower name/card. */
  reserveForLoan(loanId: string, amount: number): void {
    const stableLoanId = loanId?.trim();
    if (!stableLoanId) throw new Error('Missing stable loan ID; refusing investment reservation');
    if (this.reservedLoanIds.has(stableLoanId)) {
      throw new Error(`Duplicate loan reservation blocked: ${stableLoanId}`);
    }
    this.validateInvestmentAmount(amount);
    this.reservedLoanIds.add(stableLoanId);
    this.totalInvestment += amount;
    logger.info(`Investment reserved: loanId=${stableLoanId} amount=₹${amount}; remaining wallet: ₹${this.remainingWallet}`);
  }
}
