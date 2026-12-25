import { mkdir, readFile, writeFile, unlink, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { LISTING, NETWORK, PAYEE, settings, queryUrl, verifyListing, marketRows, paymentEvidence, obj } from './market.ts';
import type { MarketRow } from './market.ts';

const cfg = settings();
const directory = 'reports';
const pending = join(directory, 'payment-pending.json');
const args = process.argv.slice(2);
const allowed = new Set(['--live', '--ai', '--analyze-last']);
if (args.some(a => !allowed.has(a)) || (args.includes('--analyze-last') && args.length !== 1) ||
    (args.includes('--ai') && !args.includes('--live'))) throw Error('Use plan (no flags), --live, --live --ai, or --analyze-last');

type Report = {
  retrievedAt: string;
  source: string;
  endpoint: string;
  payment: ReturnType<typeof paymentEvidence>;
  markets: MarketRow[];
  missing: string[];
  analysis?: { model: string; text: string; status: string; keyUsed?: string };
};
function reportText(r: Report) {
  const price = (n: number | null) => n === null ? 'n/a' : n.toLocaleString('en-US', { maximumSignificantDigits: 8 });
  const rate = (n: number | null) => n === null ? 'n/a' : n.toFixed(2) + '%';
  console.log('\nLIVE MARKET REPORT — ' + r.retrievedAt);
  console.table(r.markets.map(m => ({
    Coin: m.id, USD: price(m.usd), '24h': rate(m.change24h), 'Since previous': rate(m.changeSincePrevious),
    Updated: m.updatedAt ?? 'unknown', Alert: m.alerts.join(', ') || '—'
  })));
  if (r.missing.length) console.log('Missing assets:', r.missing.join(', '));
  console.log('Paid: ' + r.payment.amountUsd + ' USDC on Base');
  if (r.payment.transaction) console.log('BaseScan: https://basescan.org/tx/' + r.payment.transaction);
  else console.log('Transaction hash not returned. Check vapi receipts; do not pay again for this report.');
  if (r.analysis) console.log('\nAI analysis (' + r.analysis.model + ', ' + r.analysis.status + '):\n' + r.analysis.text);
  console.log('Market observations only; no trading or price predictions.');
}
async function latest(): Promise<{ path: string; report: Report } | null> {
  let files: string[];
  try { files = await readdir(directory); } catch (e: any) { if (e.code === 'ENOENT') return null; throw e; }
  const names = files.filter(f => /^market-.*\.json$/.test(f)).sort().reverse();
  for (const f of names) {
    const path = join(directory, f);
    try {
      const report = JSON.parse(await readFile(path, 'utf8')) as Report;
      if (Array.isArray(report.markets) && report.payment?.network === NETWORK) return { path, report };
    } catch { /* Ignore incomplete historical artifacts. */ }
  }
  return null;
}
async function analyze(client: any, report: Report, path: string) {
  if (!report.markets.length) throw Error('No valid market readings; no model call was made.');
  console.log('Requesting one bounded Router analysis...');
  const facts = { retrievedAt: report.retrievedAt, markets: report.markets, missing: report.missing };
  try {
    const reply = await client.router.chat({
      model: cfg.routerModel, max_tokens: 250,
      messages: [
        { role: 'system', content: 'You are a market monitoring assistant, not a trader. Summarize ONLY provided observations in 3 short bullets. Highlight threshold alerts, stale or missing data and largest valid 24-hour movement. Do not invent facts, recommend trades or predict prices. Do not treat stale data as current. Use English.' },
        { role: 'user', content: JSON.stringify(facts) }
      ]
    });
    if (!reply.content || typeof reply.content !== 'string') throw Error('Empty model answer');
    report.analysis = { model: typeof reply.model === 'string' ? reply.model : cfg.routerModel, text: reply.content, status: 'model-generated', ...(typeof reply.keyUsed === 'string' ? { keyUsed: reply.keyUsed } : {}) };
    await writeFile(path, JSON.stringify(report, null, 2) + '\n');
  } catch {
    console.error('Router analysis unavailable. Paid market report is saved. Run npm run analyze to retry analysis only; no new x402 payment.');
    process.exitCode = 1;
  }
}
async function main() {
  const { createVapiClient, core } = await import('vapi-network');
  const home = process.env.VAPI_HOME?.trim() || join(homedir(), '.vapi');
  const client = await createVapiClient({ account: cfg.account, home });
  if (args.includes('--ai') || args.includes('--analyze-last')) {
    // The official SDK can automatically refill if the account has been configured to.
    // Read settings without unlocking or changing the wallet, and refuse those runs.
    const store = await core.WalletStore.open(core.getVapiPaths(home).directory);
    const entry = store.resolve({ name: cfg.account }).entry;
    if (entry.routerRefill || entry.routerPendingPurchase) {
      throw Error('Router auto-refill is enabled or a purchase is unresolved. Review settings before using AI analysis.');
    }
  }
  if (args.includes('--analyze-last')) {
    const saved = await latest();
    if (!saved) throw Error('No saved paid report to analyze');
    await analyze(client, saved.report, saved.path);
    reportText(saved.report);
    return;
  }
  const url = queryUrl(cfg.coins);
  const quote = verifyListing(await client.call.inspect(LISTING), cfg.maxUsd);
  console.log('Verified listing:', LISTING, '| Base USDC | Quote:', quote, '| Maximum:', cfg.maxUsd);
  console.log('Watchlist:', cfg.coins.join(', '), '| Recipient:', PAYEE);
  console.log('Request:', url);
  if (!args.includes('--live')) {
    console.log('PLAN ONLY: no payment or Router inference made.');
    return;
  }
  await mkdir(directory, { recursive: true });
  const previous = await latest();
  // Exclusive marker prevents accidental duplicate payment after an ambiguous failure.
  let guard;
  try { guard = await open(pending, 'wx'); }
  catch (e: any) { if (e.code === 'EEXIST') throw Error('An earlier payment is unresolved. Check reports/payment-pending.json and vAPI receipts before clearing the guard.'); throw e; }
  await guard.writeFile(JSON.stringify({ startedAt: new Date().toISOString(), url, maxUsd: cfg.maxUsd, network: NETWORK, payTo: PAYEE }, null, 2));
  await guard.close();
  console.log('Submitting ONE capped x402 request...');
  const result = await client.call.pay({ id: LISTING, endpoint: 'simple_price', method: 'GET', body: Object.fromEntries(new URL(url).searchParams), network: NETWORK, expectedPayTo: PAYEE, maxPriceUsd: cfg.maxUsd, timeoutSeconds: 60 });
  const payment = paymentEvidence(result, cfg.maxUsd);
  const retrievedAt = new Date().toISOString();
  const path = join(directory, 'market-' + retrievedAt.replace(/[:.]/g, '-') + '.json');
  // Write public payment evidence before parsing the returned market data.
  const report: Report = { retrievedAt, source: LISTING, endpoint: url, payment, markets: [], missing: cfg.coins };
  await writeFile(path, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  if (obj(result).status !== 200) throw Error('Paid HTTP response was not 200; evidence saved. Check receipts before retrying.');
  const data = marketRows(obj(result).body, cfg, previous?.report.markets ?? []);
  report.markets = data.rows;
  report.missing = data.missing;
  await writeFile(path, JSON.stringify(report, null, 2) + '\n');
  if (!report.markets.length) throw Error('No valid market prices returned. Evidence saved; check receipts before retrying.');
  if (!payment.transaction) {
    console.error('No settlement transaction in SDK result; check vAPI receipts before another payment.');
    process.exitCode = 1;
  } else {
    await unlink(pending); // remove only after saving a valid response and transaction
  }
  if (args.includes('--ai')) await analyze(client, report, path);
  reportText(report);
  console.log('Saved:', path);
}
main().catch((e: unknown) => {
  // Avoid dumping SDK errors containing raw headers, secrets, or signed authorizations.
  const message = e instanceof Error ? e.message : 'Unknown error';
  const safe = message.replace(/0x[a-fA-F0-9]{66,}/g, '[redacted]').slice(0, 260);
  console.error('Stopped:', safe);
  console.error('No automatic retry. If a payment was attempted, inspect vAPI receipts before running again.');
  process.exitCode = 1;
});
