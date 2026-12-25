# Base Market Agent

A small, original TypeScript agent for budget-capped crypto market monitoring using vAPI Network. It reads a live CoinGecko x402 quote on Base, pays for a batch of asset prices, detects market movements and stale data, then asks a vAPI Router model for a concise, grounded summary. It is a monitoring tool, **not a trading bot**. No swaps, staking, deposits or automatic top-ups are performed.

## What it does

- Fetches BTC, ETH and SOL in one paid CoinGecko request (custom watchlist supported).
- Captures USD price, 24-hour percentage change, volume, market cap and provider update time.
- Detects configurable price-movement thresholds and compares against the previous saved observation.
- Marks missing or stale data instead of fabricating values.
- Saves a JSON report, including public settlement evidence and a BaseScan transaction link when returned.
- Uses a single bounded vAPI Router chat for an English monitoring summary, if requested.

## Setup (Windows PowerShell; also works on macOS/Linux)

Prerequisites: Node.js 22.18+ and npm, and a ready vAPI account with an existing linked local wallet. A small USDC balance on **Base** is required for the live Call; the model requires available Router access (Compute or prepaid balance). No API key or wallet recovery phrase belongs in this project.

Install the official CLI if you do not have it yet:

```powershell
npm.cmd install -g vapi-network@0.23.0
vapi.cmd version
vapi.cmd status
```

For first-time vAPI setup, follow [the official quickstart](https://docs.vapinetwork.ai/call/quickstart/) and link the local **main** account with `vapi login --account main`. If you already have a working wallet, reuse it; do not run setup again. Approve only the allowance you intend to use. On Unix shells, use `npm` and `vapi` instead of their `.cmd` equivalents.

From the project folder:

```powershell
npm.cmd ci
Copy-Item .env.example .env
npm.cmd test
npm.cmd run plan
```

Tests use clearly synthetic fixtures for local logic only. The plan reads the live registry but sends no paid request. Check the quoted amount, watchlist, network and recipient. If the plan fails, investigate rather than overriding the safeguards.

When ready to explicitly authorize one paid price lookup and one Router model call:

```powershell
npm.cmd run live
```

For price data alone (no Router model call), run `npm.cmd run snapshot` instead. To analyze the latest saved observation without another x402 payment, run `npm.cmd run analyze`. Router inference may use your allowance/balance even on that analysis-only command.

## Costs and safety

The inspected CoinGecko listing `coingecko-x402` quoted 0.005 USDC on 25 December 2026. The agent checks the verified listing, expected HTTPS endpoint, exact scheme, Base network (`eip155:8453`), canonical USDC contract and pinned recipient. It passes the same recipient and a maximum of **0.005 USDC** to the SDK, which reads the live offer and applies the local wallet spend caps before signing. The registry price is not a guarantee of the live price. A changed offer or recipient is refused. No automatic retries, secret export, new wallets or scheduled monitoring. The agent refuses AI runs if automatic Router refill is configured or a Router purchase is unresolved. The SDK also honors the account’s existing wallet-ceiling policy; inspect your account settings before paying. This project does not alter them.

The separate optional Router request is capped to 250 output tokens and uses the linked agent's approved allowance. It is not included in the 0.005 USDC x402 price cap. Consult [Router usage and limits](https://docs.vapinetwork.ai/router/usage-and-limits/) before running.

Each run creates a local guard file before paying. If a request fails or no transaction is returned, the guard remains and blocks new paid runs. First check:

```powershell
vapi.cmd receipts --account main --limit 5
```

For an uncertain receipt, use `vapi.cmd pay --resume RECEIPT_ID`. This checks settlement without charging again. Do not remove `reports/payment-pending.json` until you have resolved the prior payment and deliberately decided that another paid lookup is necessary. If the payment settled but no hash appeared in the report, locate the matching recent receipt by time, request and recipient; do not substitute a different transaction. Local reports are excluded from Git.

## Configuration

Edit the non-secret settings in `.env`:

| Setting | Default | Meaning |
| --- | --- | --- |
| VAPI_ACCOUNT | main | Existing local vAPI wallet |
| COINS | bitcoin,ethereum,solana | Up to 10 CoinGecko asset IDs |
| ALERT_24H_PERCENT | 3 | Absolute 24-hour move threshold |
| ALERT_SNAPSHOT_PERCENT | 1 | Absolute move since previous valid observation |
| MAX_DATA_AGE_MINUTES | 20 | Mark readings stale if older or undated |
| CALL_MAX_USD | 0.005 | Hard upper limit in USDC per paid run |
| ROUTER_MODEL | venice/llama-3.2-3b | Linked Router chat model |

## Reproduce and verify

1. Run `npm run plan`, confirm it is free and shows the intended quote.
2. Run `npm run live` once. Confirm the actual returned market data and paid amount.
3. Open the actual printed BaseScan transaction and verify the USDC transfer on Base.
4. Read the saved `reports/market-*.json` locally and compare the model summary to the observed data.
5. A subsequent deliberate run can compare prices with the saved previous snapshot. No historical or synthetic response substitutes for a live payment.

Do not publish wallet secrets, account passwords, recovery phrases, raw signed payment headers, or private local reports. Public transaction hashes can be shared as proof. An AI summary may be imperfect; numerical evidence and timestamps take precedence.

## Architecture

`src/market.ts` validates provider identity, budget, market records, alerts and transaction evidence. `src/agent.ts` coordinates inspection → one x402 payment → structured snapshot → optional model summary. The vAPI SDK uses the existing account locally and records receipts. The model only sees public market facts and cannot access the signer or invoke payment tools.

Official reference: [vAPI Call SDK](https://docs.vapinetwork.ai/call/use-call/pay-with-vapi/), [vAPI SDK](https://docs.vapinetwork.ai/reference/sdk/sdk/), [Router from agents](https://docs.vapinetwork.ai/router/use-router-from-your-agents/).

MIT licensed. The initial implementation was AI-assisted and is intended to be tested and reviewed by the builder before publication. The builder completed a live run on December 25, 2026.

## Live execution evidence

- Date: December 25, 2026
- Provider: CoinGecko x402
- Network: Base
- Payment: 0.005 USDC
- CLI receipt: succeeded
- Assets: BTC, ETH, SOL
- AI model: Venice Llama 3.2 3B
- Unit tests: 6 passed

[View payment transaction on BaseScan](https://basescan.org/tx/0x10fc2194b9dccb5963f628df56237b17041025a4c27dbcae73eeca6d87f2bde0)

## Competition demo video

[Watch or download the demo video](https://github.com/llirik073/base-market-agent/releases/tag/v0.1.0)

[Matching demo transaction on BaseScan](https://basescan.org/tx/0x440a48d4d516c95b80ef2b4e8a9f8fff8c8fbffe356c0bdbbe3a50d425784407)

## Competition demo video

[Watch or download the demo video](https://github.com/llirik073/base-market-agent/releases/tag/v0.1.0)

[Matching demo transaction on BaseScan](https://basescan.org/tx/0x440a48d4d516c95b80ef2b4e8a9f8fff8c8fbffe356c0bdbbe3a50d425784407)
