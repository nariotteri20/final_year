// Runs one trade session. Every step asks the Security Agent first.
import { randomBytes } from "crypto";
import { formatEther, parseEther } from "ethers";
import { executeSwap } from "../executor";
import { aiFallbackOn, runResearch } from "../research";
import { MIN_CONFIDENCE, runRiskCheck } from "../risk-guard";
import { BASE_SEPOLIA, CONTRACTS, SecurityError, security, type Action, type AgentId } from "../security";
import { loadEnv } from "../shared/env";
import { explain } from "../shared/errors";
import { minBig, parseIntent } from "../shared/intent";
import { payAgent } from "../shared/payments";
import { savePortfolio } from "../shared/portfolio";
import { baseProvider } from "../shared/uniswap-client";
import { write0GKV } from "../shared/zero-g-client";
import { selectBestAgent } from "./selector";

// Paid per job in test USDC (6 decimals)
const FEES: Record<string, bigint> = { research: 5_000n, "risk-guard": 3_000n, executor: 10_000n };
const GAS_RESERVE = parseEther("0.0005");

export type SessionStatus = "executed" | "rejected" | "blocked" | "failed";
export interface SessionResult {
  sessionId: string;
  status: SessionStatus;
  reason: string;
  txHash?: string;
  /** True when AI_FALLBACK=rules was on: the AI decision was a fixed rule. Everything else is real. */
  simulatedAi?: boolean;
}

class Rejected extends Error {}

/** Never throws. The returned status is the real outcome; only "executed" means a trade happened. */
export async function main(strategy: string, onLog?: (msg: string) => void): Promise<SessionResult> {
  loadEnv();
  const log = (msg: string) => {
    console.log(msg);
    onLog?.(msg);
  };
  const sessionId = `session-${Date.now()}-${randomBytes(3).toString("hex")}`;
  const ctx = { sessionId };

  let result: SessionResult;
  const simulatedAi = aiFallbackOn();
  if (simulatedAi) log("[Orchestrator] NOTE: AI_FALLBACK=rules is on. The AI decision is SIMULATED by a fixed rule; prices, security checks, 0G records and the swap are real.");
  try {
    const txHash = await runSession(strategy, ctx, log);
    result = { sessionId, status: "executed", reason: "swap confirmed on Base Sepolia", txHash };
  } catch (e: any) {
    const status: SessionStatus = e instanceof SecurityError ? "blocked" : e instanceof Rejected ? "rejected" : "failed";
    result = { sessionId, status, reason: explain(e) };
  }
  if (simulatedAi) result.simulatedAi = true;

  // Closing records. Problems here are shown, and never change the real outcome.
  if (result.status === "executed") {
    try {
      const { portfolio } = await savePortfolio(result.txHash!);
      log(`[Orchestrator] Portfolio updated: ${portfolio.exposurePct}% in USDC`);
    } catch (e: any) {
      log(`[Orchestrator] WARNING: the portfolio record was not updated: ${explain(e)}`);
    }
  }
  try {
    await write0GKV({ key: `orchestrator:state:${sessionId}`, value: { strategy, ...result, ts: Date.now() } });
    const anchor = await security().anchorSession(sessionId);
    if (anchor) log(`[Security] Decisions stored on 0G: https://chainscan-galileo.0g.ai/tx/${anchor}`);
  } catch (e: any) {
    log(`[Orchestrator] WARNING: the final record was not stored on 0G: ${explain(e)}`);
  }
  log(`[Orchestrator] Session ${result.status.toUpperCase()}: ${result.reason}`);
  return result;
}

async function runSession(strategy: string, ctx: { sessionId: string }, log: (m: string) => void): Promise<string> {
  const guard = security();
  const start = (id: AgentId, detail: string) => guard.require(id, { kind: "run", detail }, ctx);

  await start("orchestrator-001", "start session");
  log(`[Orchestrator] Session ${ctx.sessionId}`);

  const intent = parseIntent(strategy);
  if (!intent.supported) throw new Rejected(`Strategy not supported: ${intent.reason}`);
  log(`[Orchestrator] ETH to USDC, ${intent.reason}`);

  const { txHash: startTx } = await write0GKV({
    key: `orchestrator:state:${ctx.sessionId}`,
    value: { strategy, status: "started", ts: Date.now() },
  });
  log(`[0G] Session stored: https://chainscan-galileo.0g.ai/tx/${startTx}`);

  const provider = await baseProvider();
  const researcher = await selectBestAgent("research", provider);
  const riskGuard = await selectBestAgent("risk-guard", provider);
  const executor = await selectBestAgent("executor", provider);
  log(`[Orchestrator] Agents: ${researcher}, ${riskGuard}, ${executor}`);

  const hire = async (id: AgentId, role: string) => {
    await start(id, `work for ${ctx.sessionId}`);
    log(`[Payment] Paying ${id} $${(Number(FEES[role]) / 1e6).toFixed(3)} in test USDC...`);
    log(`[Payment] Paid ${id}, transaction ${await payAgent(id, FEES[role], ctx)}`);
  };

  // 1. Research
  await hire(researcher, "research");
  const research = await runResearch({ strategy, sessionId: ctx.sessionId, ctx, log });
  if (!research.yes) throw new Rejected(`Research advised against this trade: ${research.reason}`);
  if (research.confidence < MIN_CONFIDENCE) {
    throw new Rejected(`AI confidence ${research.confidence}% is below the ${MIN_CONFIDENCE}% minimum`);
  }

  // 2. Risk Guard
  await hire(riskGuard, "risk-guard");
  const risk = await runRiskCheck({ sessionId: ctx.sessionId, verdict: research, log });
  if (!risk.approved) throw new Rejected(`Risk Guard refused: ${risk.flags.join(", ")}`);

  // 3. Size: the smallest of what was asked, what Risk Guard allows and the fixed limit
  const policy = guard.policy.agents[executor];
  const size = minBig(intent.amountWei, risk.maxSizeWei, policy.limits.ETH!.perTx);
  if (size < intent.amountWei) log(`[Orchestrator] Size cut from ${formatEther(intent.amountWei)} to ${formatEther(size)} ETH to stay within the limits`);
  const balance = await provider.getBalance(policy.wallet!);
  if (balance < size + GAS_RESERVE) {
    throw new Error(`NOT_ENOUGH_FUNDS: the executor wallet has ${formatEther(balance)} test ETH and needs ${formatEther(size + GAS_RESERVE)}`);
  }

  // 4. Security Agent, before the executor is paid. Larger trades wait here for the owner.
  const action: Action = {
    kind: "swap", chainId: BASE_SEPOLIA, contract: CONTRACTS.SWAP_ROUTER, asset: "ETH", amount: size,
    recipient: policy.wallet!, tokenOut: CONTRACTS.USDC, minOut: 1n, maxFee: 0n,
  };
  const decision = await guard.preflight(executor, action, ctx);
  log(`[Security] ${decision.decision}: ${decision.reason}`);
  if (decision.decision === "BLOCK") throw new SecurityError(decision);
  if (decision.decision === "REVIEW") {
    const rid = decision.code.split(":")[1];
    log(`[Security] Waiting up to ${guard.policy.reviewTtlMs / 60_000} minutes. In the project folder run: npm run security -- approve ${rid}`);
    if (!(await guard.waitForReview(decision))) throw new Rejected("the trade was not approved by the owner");
    log("[Security] Approved by the owner");
  }

  // 5. Executor
  await hire(executor, "executor");
  const trade = await executeSwap({ amountInWei: size, confidence: research.confidence, ctx, log });
  return trade.txHash;
}

if (typeof require !== "undefined" && require.main === module) {
  const strategy = process.argv.slice(2).join(" ").trim();
  if (!strategy) {
    console.error('Usage: npm run agent -- "Swap 0.002 ETH to USDC if the price is stable"');
    process.exit(1);
  }
  main(strategy).then((r) => process.exit(r.status === "executed" ? 0 : 1));
}
