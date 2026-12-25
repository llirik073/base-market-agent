import test from 'node:test';
import assert from 'node:assert/strict';
import { settings, queryUrl, marketRows, verifyListing, paymentEvidence, transactionHash, PAYEE, USDC, NETWORK, ENDPOINT } from '../src/market.ts';

// Synthetic fixtures are for offline unit tests only; the live agent never uses them.
const now = Date.parse('2026-12-25T12:00:00Z');
const cfg = settings({ COINS: 'bitcoin,ethereum' });
const valid = { verification: 'verified', method: 'GET', url: ENDPOINT + '?ids=bitcoin', price: '$0.005', payment: { scheme: 'exact', network: NETWORK, asset: USDC, payTo: PAYEE } };
test('watchlist and price cap', () => {
  assert.throws(() => settings({ CALL_MAX_USD: '0.006' }));
  assert.throws(() => settings({ COINS: 'bitcoin,https://example.com' }));
  const q = new URL(queryUrl(cfg.coins));
  assert.equal(q.searchParams.get('ids'), 'bitcoin,ethereum');
  assert.equal(q.searchParams.get('include_24hr_change'), 'true');
});
test('fail closed if listed identity or maximum changes', () => {
  assert.equal(verifyListing(valid, 0.005), 0.005);
  assert.throws(() => verifyListing({ ...valid, price: '$0.01' }, 0.005));
  assert.throws(() => verifyListing({ ...valid, payment: { ...valid.payment, payTo: '0x0000000000000000000000000000000000000000' } }, 0.005));
  assert.throws(() => verifyListing({ ...valid, payment: { ...valid.payment, network: 'eip155:1' } }, 0.005));
});
test('fresh prices trigger alerts and missing assets are explicit', () => {
  const result = marketRows({ bitcoin: { usd: 110, usd_24h_change: 4.5, last_updated_at: now / 1000 } }, cfg, [], now);
  assert.equal(result.rows[0].usd, 110);
  assert.deepEqual(result.rows[0].alerts, ['24H_RISE']);
  assert.deepEqual(result.missing, ['ethereum']);
});
test('stale data must not trigger market move alerts', () => {
  const data = { bitcoin: { usd: 110, usd_24h_change: 10, last_updated_at: now / 1000 - 3600 } };
  const row = marketRows(data, cfg, [], now).rows[0];
  assert.equal(row.stale, true);
  assert.deepEqual(row.alerts, ['STALE_OR_UNDATED']);
});
test('previous snapshot comparison requires newer valid data', () => {
  const previous = marketRows({ bitcoin: { usd: 100, last_updated_at: now / 1000 - 120 } }, cfg, [], now).rows;
  const current = marketRows({ bitcoin: { usd: 102, last_updated_at: now / 1000 } }, cfg, previous, now).rows[0];
  assert.ok(Math.abs(current.changeSincePrevious! - 2) < 0.0001);
  assert.ok(current.alerts.includes('SNAPSHOT_RISE'));
  const same = marketRows({ bitcoin: { usd: 102, last_updated_at: now / 1000 - 120 } }, cfg, previous, now).rows[0];
  assert.equal(same.changeSincePrevious, null);
});
test('payment evidence extracts only known transaction fields', () => {
  const hash = '0x' + 'a'.repeat(64);
  const payment = { network: NETWORK, amountUsd: '0.005', asset: USDC, payTo: PAYEE, settlement: { success: true, transaction: hash } };
  assert.equal(paymentEvidence({ payment }, 0.005).transaction, hash);
  assert.equal(transactionHash({ signature: hash }), null);
  assert.throws(() => paymentEvidence({ payment: { ...payment, amountUsd: '0.006' } }, 0.005));
  assert.throws(() => paymentEvidence({ payment: { ...payment, settlement: { success: false } } }, 0.005));
});
