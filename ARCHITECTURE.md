# Architecture

See [README.md](README.md) for what the project does, its limits and setup.

| Folder | Purpose |
|---|---|
| `frontend/app` | Website and API routes. Routes that trade or sign need the admin token. |
| `frontend/agents/orchestrator` | Runs one session and returns its real outcome |
| `frontend/agents/research` | Market data and the AI model on 0G Compute |
| `frontend/agents/risk-guard` | Fixed trading rules |
| `frontend/agents/executor` | Quote, swap, receipt, outcome |
| `frontend/agents/security` | Policy, decisions, state, audit log, key vault, guarded signer, owner commands |
| `frontend/agents/shared` | 0G, Uniswap, KeeperHub, payments, ledger clients |
| `frontend/agents/telegram` | Telegram bot |
| `contracts` | `AgentRegistry` and `ReputationLedger` |

## How a signature is made

```mermaid
sequenceDiagram
    participant A as Agent
    participant G as GuardedSigner
    participant S as Security Agent
    participant Z as 0G storage
    A->>G: transaction
    G->>G: decode the final bytes
    G->>G: check the swap price with its own quote
    G->>S: authorize(agent, action)
    S->>S: limits, allowlists, kill switch, then reserve the budget and log
    S-->>G: ALLOW, REVIEW or BLOCK
    G->>Z: store the decision (swaps)
    G->>S: check the kill switch again
    G-->>A: signed transaction, or an error
```

Agents get a `GuardedSigner`, never a key. State is one file with an exclusive lock, so two requests or two processes cannot spend the same budget. Every decision goes to a hash-chained local log first. Session decisions and most owner commands are then copied to 0G (see Known limits in the README).
