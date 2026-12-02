// Payment provider adapters. Flutterwave covers GH, NG, KE, TZ.
import crypto from 'node:crypto';

const SK = process.env.FLUTTERWAVE_SECRET_KEY;
export const LIVE = !!SK && process.env.PAYMENT_PROVIDER !== 'mock';

export class ProviderError extends Error { constructor(m: string, public http: number) { super(m); } }
export type PayStatus = 'success' | 'failed' | 'pending';
export interface Provider {
  name: string; live: boolean;
  initialize(a: { reference: string; amount: number; currency: string; email: string; callbackUrl: string; metadata: object }): Promise<{ url: string | null }>;
  verify(reference: string): Promise<{ status: PayStatus; amount: number; currency: string }>;
  banks(country: string): Promise<{ name: string; code: string }[]>;
  resolve(a: { account_number: string; bank_code: string }): Promise<{ account_name: string | null }>;
  createRecipient(a: { type: string; name: string; account_number: string; bank_code: string; currency: string }): Promise<string>;
  transfer(a: { reference: string; amount: number; recipient: string; reason: string }): Promise<{ status: string }>;
  verifyTransfer(reference: string): Promise<{ status: PayStatus }>;
  verifyWebhook(raw: string, sig: string | null): boolean;
  parseWebhook(b: any): { kind: 'payment' | 'transfer'; reference: string; status: PayStatus; amount?: number; currency?: string } | null;
}

async function fw(path: string, method = 'GET', body?: object): Promise<any> {
  const r = await fetch('https://api.flutterwave.com/v3' + path, { method, headers: { Authorization: 'Bearer ' + SK, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.status === 'error') throw new ProviderError(d.message || 'Payment provider error', r.status);
  return d.data;
}

// Flutterwave currency -> payment methods
const FW_PAYMENT_OPTIONS: Record<string, string> = {
  GHS: 'mobilemoneyghan,card',
  NGN: 'card,banktransfer,ussd',
  KES: 'mobilemoneykenya,card',
  TZS: 'mobilemoneytanzania,card',
};
// Flutterwave country code for bank list
const FW_COUNTRY: Record<string, string> = { GH: 'GH', NG: 'NG', KE: 'KE', TZ: 'TZ' };
// Mobile money network codes per method name
const FW_MOMO_NETWORK: Record<string, string> = {
  'MTN Mobile Money': 'MTN',
  'Telecel Cash': 'VDF',
  'AirtelTigo Money': 'ATL',
  'M-Pesa Kenya': 'MPesa',
  'M-Pesa Tanzania': 'Mpesa',
  'Tigo Pesa': 'Tigo',
  'Airtel Money Tanzania': 'Airtel',
};

const flutterwave: Provider = {
  name: 'flutterwave', live: true,
  async initialize({ reference, amount, currency, email, callbackUrl, metadata }) {
    const d = await fw('/payments', 'POST', {
      tx_ref: reference,
      amount: amount / 100, // Flutterwave uses major units
      currency,
      redirect_url: callbackUrl,
      customer: { email },
      payment_options: FW_PAYMENT_OPTIONS[currency] ?? 'card',
      meta: metadata,
    });
    return { url: d.link };
  },
  async verify(reference) {
    const d = await fw(`/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`);
    const status: PayStatus = d.status === 'successful' ? 'success' : ['failed', 'cancelled'].includes(d.status) ? 'failed' : 'pending';
    // Flutterwave returns major units — convert back to minor
    return { status, amount: Math.round((d.amount ?? 0) * 100), currency: d.currency ?? '' };
  },
  async banks(country) {
    const d = await fw(`/banks/${FW_COUNTRY[country] ?? country}`);
    return (Array.isArray(d) ? d : []).map((b: any) => ({ name: b.name, code: String(b.code) }));
  },
  async resolve({ account_number, bank_code }) {
    const d = await fw(`/accounts/resolve`, 'POST', { account_number, account_bank: bank_code });
    return { account_name: d.account_name ?? null };
  },
  async createRecipient({ type, name, account_number, bank_code, currency }) {
    const isMomo = type === 'mobile_money';
    const d = await fw('/transfers/beneficiaries', 'POST', isMomo
      ? { account_type: 'mobile_money_wallet', account_number, mobile_money_network: bank_code, currency, beneficiary_name: name }
      : { account_type: 'bank_account', account_number, account_bank: bank_code, currency, beneficiary_name: name });
    return String(d.id);
  },
  async transfer({ reference, amount, recipient, reason }) {
    const d = await fw('/transfers', 'POST', {
      account_bank: 'beneficiary',
      beneficiary_id: Number(recipient),
      amount: amount / 100, // major units
      narration: reason,
      reference,
      debit_currency: 'NGN', // Flutterwave debits from your balance currency
    });
    const status = d.status === 'SUCCESSFUL' ? 'success' : d.status === 'FAILED' ? 'failed' : 'pending';
    return { status };
  },
  async verifyTransfer(reference) {
    const d = await fw(`/transfers?reference=${encodeURIComponent(reference)}`);
    const row = Array.isArray(d) ? d[0] : d;
    const status: PayStatus = row?.status === 'SUCCESSFUL' ? 'success' : row?.status === 'FAILED' ? 'failed' : 'pending';
    return { status };
  },
  verifyWebhook(raw, sig) {
    const secret = process.env.FLUTTERWAVE_WEBHOOK_SECRET || SK!;
    const x = crypto.createHmac('sha256', secret).update(raw).digest('hex');
    const g = sig || '';
    return g.length === x.length && crypto.timingSafeEqual(Buffer.from(g), Buffer.from(x));
  },
  parseWebhook(b) {
    const d = b?.data || {};
    if (b?.event === 'charge.completed' && d.status === 'successful')
      return { kind: 'payment', reference: d.tx_ref, status: 'success', amount: Math.round((d.amount ?? 0) * 100), currency: d.currency };
    if (b?.event === 'charge.completed' && ['failed', 'cancelled'].includes(d.status))
      return { kind: 'payment', reference: d.tx_ref, status: 'failed', amount: Math.round((d.amount ?? 0) * 100), currency: d.currency };
    if (b?.event === 'transfer.completed' && d.status === 'SUCCESSFUL')
      return { kind: 'transfer', reference: d.reference, status: 'success' };
    if (b?.event === 'transfer.completed' && d.status === 'FAILED')
      return { kind: 'transfer', reference: d.reference, status: 'failed' };
    return null;
  },
};

export { FW_MOMO_NETWORK as MOMO_NETWORK };
// Local development stand-in: no money moves. A dev-only button and a delayed fake payout complete the flow.
const mock: Provider = {
  name: 'mock', live: false,
  async initialize() { return { url: null }; }, async verify() { return { status: 'pending', amount: 0, currency: '' }; },
  async banks() { return [{ name: 'Sample Bank', code: '000' }]; }, async resolve() { return { account_name: null }; },
  async createRecipient() { return 'MOCK_RCP'; }, async transfer() { return { status: 'pending' }; }, async verifyTransfer() { return { status: 'pending' }; },
  verifyWebhook() { return false; }, parseWebhook() { return null; }
};
export const provider = (): Provider => (LIVE ? flutterwave : mock);
