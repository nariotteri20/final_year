# Axiom-Fi

> *"Finally, trading tools that have something to lose."*

<p align="center">
  <img src="https://img.shields.io/badge/0G_Network-Trust_Layer-blue?style=for-the-badge" />
  <img src="https://img.shields.io/badge/Uniswap_V3-Liquidity_Engine-ff007a?style=for-the-badge" />
  <img src="https://img.shields.io/badge/KeeperHub-Execution_Layer-orange?style=for-the-badge" />
  <img src="https://img.shields.io/badge/Base_Sepolia-Settlement-0052FF?style=for-the-badge" />
  <img src="https://img.shields.io/badge/TypeScript-Agent_Pipeline-3178C6?style=for-the-badge" />
</p>

Several agents work together to trade on **Base Sepolia (testnet only)**. An AI model gives advice, fixed rules decide, and one **Security Agent** controls every agent. No agent can sign, pay or trade without its approval.

## How a trade works

```mermaid
graph TD
    U[Website, Telegram or command line] --> O[Orchestrator]
    O -->|pays test USDC| R[Research: live prices + AI on 0G Compute]
    O -->|pays test USDC| G[Risk Guard: fixed rules]
    O -->|pays test USDC| E[Executor: Uniswap V3 swap]
    S{{Security Agent: ALLOW / REVIEW / BLOCK}}
    O & R & G & E -->|every action| S
    S -->|signs only approved transactions| K[KeeperHub broadcasts]
    K --> B[Base Sepolia]
    S -->|decisions| Z[0G storage]
```

1. The strategy is read. Only **ETH to USDC** is supported.
2. Research gets live market data and asks the AI model for YES or NO and a confidence score. Below 70% the session stops.
3. Risk Guard refuses if more than 50% of the executor wallet is already USDC, and caps the size.
4. The Security Agent checks the trade. Above 0.005 ETH it waits for the owner.
5. The executor builds the swap. The final transaction is decoded and checked again just before signing.
6. The result is read from the chain, scored in `ReputationLedger`, and stored on 0G.

A session ends as `executed`, `rejected`, `blocked` or `failed`. Only `executed` means a swap was confirmed.

## Security Agent

All limits are in [policy.ts](frontend/agents/security/policy.ts) and cannot be changed while running.

| Agent | May do | Limits |
|---|---|---|
| orchestrator-001 | pay other agents | 0.01 USDC per payment, 0.5 per day, 12 calls/min |
| research-001 | use and fund 0G Compute | 3 test 0G per day, 30 calls/min |
| risk-guard-001 | nothing on-chain | 10 calls/min |
| executor-001 | swap, write to the ledger | **0.01 ETH per trade, 0.05 per day, approval above 0.005**, 10 calls/min |
| storage-001 | write to 0G storage | 0.01 test 0G storage fee per write, 1 per day, 30 calls/min |
| admin-001 | register agents | 10 calls/min |

- Only listed chains, contracts, tokens, recipients and AI providers are allowed. Mainnets are always blocked.
- Token approvals, typed-data signatures and any unrecognised call are blocked.
- Swaps must pay out to the executor's own wallet, at most 3% below a price the guard checks itself.
- Three violations in an hour pause an agent.
- If the state file, the log or 0G storage fails, the trade is blocked.
- While the app runs, only [vault.ts](frontend/agents/security/vault.ts) reads keys. (The wallet setup and contract deployment commands also use them.) A test fails if any other file does.

```bash
npm run security -- status
npm run security -- approve <id>     # or: reject <id>
npm run security -- kill             # or: resume
npm run security -- pause executor-001
npm run security -- audit            # checks that the local log was not edited
```

## Setup

You need Node.js 20+, a [KeeperHub](https://app.keeperhub.com) API key, and test tokens.

```bash
npm run install:all
npm run setup-wallets                # creates frontend/.env and new testnet wallets
npm run security -- init
```

Add `KEEPERHUB_API_KEY` to `frontend/.env`, then fund the addresses that were printed:

| Wallet | Needs | From |
|---|---|---|
| Deployer | 0.01 ETH, 1+ test 0G | [Base Sepolia faucet](https://www.alchemy.com/faucets/base-sepolia), [0G faucet](https://faucet.0g.ai) |
| Executor | 0.05 ETH | Base Sepolia faucet |
| Orchestrator | 0.005 ETH, 1 test USDC | Base Sepolia faucet, [Circle faucet](https://faucet.circle.com) |
| Research | 3.5 test 0G | 0G faucet |

> **The 0G faucet gives only about 0.1 per wallet per day.** 0G Compute needs a 3 0G deposit, and one trade session writes to storage about nine times (roughly 0.4 test 0G). Ask for more in the 0G Discord.

```bash
npm run deploy                       # put the two printed addresses in frontend/.env
npm run security -- fund-compute     # once, for the AI model
npm run dev                          # http://localhost:3000
npm run bot                          # optional Telegram bot
npm run agent -- "Swap 0.002 ETH to USDC if the price is stable"
```

On the website, enter the `ADMIN_TOKEN` from `frontend/.env` in the Terminal. On Telegram, only IDs in `TELEGRAM_ALLOWED_USERS` can trade.

If no size is given, a trade uses 0.005 ETH, which needs no approval.

On Windows, if `npm run build` fails with "Expected workStore", open the folder with a capital drive letter: `cd C:\path\to\Axiom-Fi`.

## Tests

```bash
npm test                # limits, blocked cases, bypass check (offline)
npm run test:fork       # whole sessions on a local copy of Base Sepolia
.\test-e2e.ps1          # checks a running site; add -Trade for one real testnet trade
```

The fork test uses the real Uniswap contracts. The AI answer, market prices, 0G storage and KeeperHub are replaced, because they need funded accounts.

## Known limits

- These stay in the local log and are not copied to 0G: the storage agent's own approvals, the kill command, and anything decided while 0G is down.
- Approvals are given on the command line. Other code in the same process could call the same functions; a test checks that none does.
- A complete trade has not yet been run on the live testnet with this version.
- The score measures how well swaps fill against the quote. It is not profit or loss.
- Keys are in `frontend/.env` on the same machine. The checks stop the agents and the AI, not someone who can run code on that machine. Real money would need a separate signing service.
- Security state is a local file, so run one server with a normal disk. Serverless hosting such as Vercel will not work.
- 0G has no public read nodes on this testnet, so saved state is read from a local copy made after each confirmed write.
- KeeperHub receives the signed transaction and could delay it, but cannot change it.
- Agents registered on the Onboard page are public records. They cannot trade until the owner adds them to the policy.
- Agent payments are normal USDC transfers, not the x402 protocol.
- Swaps call Uniswap's router directly, because its Trading API did not serve this testnet.

## Earlier on-chain records

Made by a previous version during development:

| Event | 0G Chain Scan Link |
|---|---|
| Audit Log Write | https://chainscan-galileo.0g.ai/tx/0x60d7b881dc3a9095fa434d407a9a6247b23a81879f1a2f76c1ce15c0d48c1642 |
| KV State Write | https://chainscan-galileo.0g.ai/tx/0xd9047ede4a0d55c60cfc4f7b30cdfea7f18d73c9e01dd69cfa56b790ba396c68 |
| Risk Assessment | https://chainscan-galileo.0g.ai/tx/0x88a30e88d823a2999a862b9cd1df52d37e34a6ba82c891c82923987ec7684995 |
