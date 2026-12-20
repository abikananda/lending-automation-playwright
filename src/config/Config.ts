import 'dotenv/config';

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function numberEnv(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${name} must be a number`);
  return parsed;
}

function boolEnv(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  if (!value) return fallback;
  return value.toLowerCase() === 'true';
}

export const config = {
  lendenClubUrl: required('LENDENCLUB_URL', 'https://app.lendenclub.com'),
  backendUrl: required('BACKEND_URL', 'http://localhost:8081'),
  username: required('LENDER_USERNAME'),
  backendApiKey: required('BACKEND_API_KEY'),
  backendAuthHeader: required('BACKEND_AUTH_HEADER', 'X-API-Key'),
  headless: boolEnv('HEADLESS', false),
  slowMo: numberEnv('SLOW_MO', 100),
  apiTimeout: numberEnv('API_TIMEOUT', 30_000),
  uiTimeout: numberEnv('UI_TIMEOUT', 30_000),
  // Structural selector derived from the user-supplied authenticated wallet HTML.
  // Override only after re-inspecting the available-wallet element in the current UI.
  walletBalanceSelector: process.env.WALLET_BALANCE_SELECTOR?.trim() || "div.MuiBox-root:has(> div.MuiBox-root > svg[viewBox=\"0 0 24 24\"]) > div.MuiBox-root > span.MuiBox-root",
  lendingSuccessUrlPattern: required('LENDING_SUCCESS_URL_PATTERN', 'manual-lending-success'),
  backendHealthPath: required('BACKEND_HEALTH_PATH', '/actuator/health'),
  lenderDataPath: required('LENDER_DATA_PATH', '/api/lender/data'),
  lenderConfigPath: required('LENDER_CONFIG_PATH', '/api/lender/config'),
  lenderSessionPath: required('LENDER_SESSION_PATH', '/api/lender/session'),
  otpPath: required('OTP_PATH', '/api/fetchOtp'),
  evaluationPath: required('EVALUATION_PATH', '/api/borrower/evaluate'),
  npaBorrowerPath: required('NPA_BORROWER_PATH', '/api/npa-borrowers'),
  persistence: {
    borrower: process.env.PERSIST_BORROWER_PATH,
    evaluation: process.env.PERSIST_EVALUATION_PATH,
    investment: required('PERSIST_INVESTMENT_PATH', '/api/investment/status'),
    session: process.env.PERSIST_SESSION_PATH,
    result: process.env.PERSIST_RESULT_PATH,
  },
} as const;
