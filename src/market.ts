export const LISTING = 'coingecko-x402';
export const NETWORK = 'eip155:8453';
export const PAYEE = '0x110cdBba7FE6434Ec4CE3464CC523942ad6Fb784';
export const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const ENDPOINT = 'https://pro-api.coingecko.com/api/v3/x402/simple/price';
export const HARD_CAP = 0.005;

export type MarketRow = {
  id: string;
  usd: number;
  change24h: number | null;
  volume24hUsd: number | null;
  marketCapUsd: number | null;
  updatedAt: string | null;
  stale: boolean;
  changeSincePrevious: number | null;
  alerts: string[];
};

export function obj(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected a JSON object');
  return value as Record<string, any>;
}
export function jsonObject(value: unknown) {
  return obj(typeof value === 'string' ? JSON.parse(value) : value);
}
export function numberSetting(raw: string | undefined, fallback: number, min: number, max: number) {
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) throw Error('Invalid numeric setting');
  return value;
}
export function settings(env: NodeJS.ProcessEnv = process.env) {
  const coins = [...new Set((env.COINS ?? 'bitcoin,ethereum,solana').split(',').map(s => s.trim().toLowerCase()))];
  if (coins.length > 10 || coins.some(s => !/^[a-z0-9][a-z0-9-]{0,79}$/.test(s))) {
    throw Error('COINS must contain one to ten CoinGecko IDs, separated by commas');
  }
  const account = env.VAPI_ACCOUNT ?? 'main';
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(account)) throw Error('Invalid VAPI_ACCOUNT');
  return {
    account, coins,
    maxUsd: numberSetting(env.CALL_MAX_USD, HARD_CAP, 0.000001, HARD_CAP),
    alert24h: numberSetting(env.ALERT_24H_PERCENT, 3, 0.1, 100),
    alertSnapshot: numberSetting(env.ALERT_SNAPSHOT_PERCENT, 1, 0.1, 100),
    maxAge: numberSetting(env.MAX_DATA_AGE_MINUTES, 20, 1, 1440),
    routerModel: env.ROUTER_MODEL ?? 'venice/llama-3.2-3b'
  };
}
export function queryUrl(coins: string[]) {
  const url = new URL(ENDPOINT);
  for (const [key, value] of Object.entries({
    ids: coins.join(','), vs_currencies: 'usd',
    include_market_cap: 'true', include_24hr_vol: 'true',
    include_24hr_change: 'true', include_last_updated_at: 'true'
  })) url.searchParams.set(key, value);
  return url.toString();
}
export function verifyListing(value: unknown, maxUsd: number) {
  const listing = obj(value);
  const payment = obj(listing.payment);
  const price = Number(String(listing.price).replace(/^\$/, ''));
  const url = new URL(listing.url);
  if (listing.verification !== 'verified' || listing.method !== 'GET' ||
      url.origin + url.pathname !== ENDPOINT ||
      payment.scheme !== 'exact' || payment.network !== NETWORK ||
      String(payment.asset).toLowerCase() !== USDC.toLowerCase() ||
      String(payment.payTo).toLowerCase() !== PAYEE.toLowerCase() ||
      !Number.isFinite(price) || price <= 0 || price > maxUsd) {
    throw Error('Listing identity, network, recipient, asset or quoted price changed. No payment sent.');
  }
  return price;
}
function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
export function marketRows(raw: unknown, cfg: ReturnType<typeof settings>, previous: MarketRow[] = [], now=Date.now()) {
  const data = jsonObject(raw);
  const missing: string[] = [];
  const rows: MarketRow[] = [];
  for (const id of cfg.coins) {
    const coin = data[id];
    const usd = finite(coin?.usd);
    if (usd === null || usd <= 0) { missing.push(id); continue; }
    const change24h = finite(coin.usd_24h_change);
    const epoch = finite(coin.last_updated_at);
    const updatedMs = epoch === null ? null : epoch * 1000;
    const updatedAt = updatedMs !== null && updatedMs > 0 && updatedMs < 8.64e15 ? new Date(updatedMs).toISOString() : null;
    const stale = updatedAt === null || updatedMs! > now + 60_000 || now - updatedMs! > cfg.maxAge * 60_000;
    const prior = previous.find(r => r.id === id && !r.stale && r.usd > 0 && r.updatedAt);
    const comparable = !stale && prior && Date.parse(prior.updatedAt!) < updatedMs!;
    const changeSincePrevious = comparable ? (usd / prior.usd - 1) * 100 : null;
    const alerts: string[] = [];
    if (stale) alerts.push('STALE_OR_UNDATED');
    if (!stale && change24h !== null && Math.abs(change24h) >= cfg.alert24h) alerts.push(change24h >= 0 ? '24H_RISE' : '24H_FALL');
    if (changeSincePrevious !== null && Math.abs(changeSincePrevious) >= cfg.alertSnapshot) alerts.push(changeSincePrevious >= 0 ? 'SNAPSHOT_RISE' : 'SNAPSHOT_FALL');
    rows.push({ id, usd, change24h, volume24hUsd: finite(coin.usd_24h_vol), marketCapUsd: finite(coin.usd_market_cap), updatedAt, stale, changeSincePrevious, alerts });
  }
  return { rows, missing };
}
export function transactionHash(payment: any): string | null {
  const allowed = /^(0x)[a-fA-F0-9]{64}$/;
  const candidates = [payment, payment?.settlement, payment?.receipt, payment?.settlement?.receipt, payment?.settlement?.response];
  for (const item of candidates) {
    if (!item || typeof item !== 'object') continue;
    for (const key of ['transaction', 'transactionHash', 'txHash', 'tx_hash']) {
      if (typeof item[key] === 'string' && allowed.test(item[key])) return item[key];
    }
  }
  return null;
}
export function paymentEvidence(result: unknown, maxUsd: number) {
  const r = obj(result);
  const p = obj(r.payment);
  const amountUsd = Number(p.amountUsd);
  if (p.network !== NETWORK || String(p.asset).toLowerCase() !== USDC.toLowerCase() ||
    String(p.payTo).toLowerCase() !== PAYEE.toLowerCase() ||
    !Number.isFinite(amountUsd) || amountUsd <= 0 || amountUsd > maxUsd ||
    p.settlement?.success === false) throw Error('Payment response was not consistent with the approved terms. Check vAPI receipts.');
  return { network: NETWORK, amountUsd, payTo: PAYEE, transaction: transactionHash(p) };
}
