// Executor: quote, build, sign through the Security Agent, broadcast through KeeperHub,
// then read the real result from the chain.
import { Interface, Transaction, formatEther, formatUnits, type TransactionReceipt } from "ethers";
import { CONTRACTS, getSigner, type Context } from "../security";
import { recordDecision, recordOutcome } from "../shared/attestation";
import { requireEnv } from "../shared/env";
import { explain } from "../shared/errors";
import { executeWorkflow, registerBroadcast, waitForExecution } from "../shared/keeperhub-client";
import { waitForReceipt } from "../shared/receipt";
import { baseProvider, bestQuote, buildSwap } from "../shared/uniswap-client";
import { write0GLog } from "../shared/zero-g-client";

const SLIPPAGE_BPS = 100n; // 1%. The Security Agent refuses anything above 3%.
const ERC20 = new Interface(["event Transfer(address indexed from, address indexed to, uint256 value)"]);

export interface TradeResult { txHash: string; amountInWei: bigint; usdcReceived: bigint; vsQuoteBps: number }

/** USDC that really arrived in `wallet`, from the receipt's own event logs. */
export function usdcReceived(receipt: Pick<TransactionReceipt, "logs">, wallet: string): bigint {
  let total = 0n;
  for (const l of receipt.logs) {
    if (l.address.toLowerCase() !== CONTRACTS.USDC.toLowerCase()) continue;
    const e = ERC20.parseLog({ topics: [...l.topics], data: l.data });
    if (e && e.args.to.toLowerCase() === wallet.toLowerCase()) total += e.args.value;
  }
  return total;
}

export async function executeSwap(params: {
  amountInWei: bigint;
  confidence: number;
  ctx: Context;
  log: (msg: string) => void;
}): Promise<TradeResult> {
  const { amountInWei, ctx, log } = params;
  requireEnv("KEEPERHUB_API_KEY"); // fail before anything is recorded or signed

  const provider = await baseProvider();
  const signer = getSigner("executor-001", provider, { ctx });
  const wallet = await signer.getAddress();

  const quote = await bestQuote(amountInWei);
  const minOut = (quote.amountOut * (10_000n - SLIPPAGE_BPS)) / 10_000n;
  log(`[Executor] Uniswap quote: ${formatEther(amountInWei)} ETH for ${formatUnits(quote.amountOut, 6)} USDC (${quote.fee / 10_000}% pool)`);

  const decision = await recordDecision(
    { session: ctx.sessionId, amountIn: amountInWei.toString(), quote: quote.amountOut.toString(), fee: quote.fee },
    params.confidence,
    ctx
  );
  log(`[Executor] Decision recorded on the ReputationLedger: ${decision.decisionHash}`);

  const swap = buildSwap({ amountIn: amountInWei, fee: quote.fee, minOut, recipient: wallet });
  const { from, ...tx } = await signer.populateTransaction({ ...swap, from: wallet });
  log("[Executor] Asking the Security Agent to check and sign the final transaction...");
  const signedTx = await signer.signTransaction(tx as any);
  const signed = Transaction.from(signedTx);
  const txHash = signed.hash!;

  let workflowId = "";
  let keeperError = "";
  let auditTrail: object[] = [];
  try {
    workflowId = await registerBroadcast(`axiom-swap-${ctx.sessionId}`, signedTx);
    log(`[KeeperHub] Workflow: https://app.keeperhub.com/workflows/${workflowId}`);
    auditTrail = await waitForExecution(await executeWorkflow(workflowId));
  } catch (e: any) {
    keeperError = e.message;
    log(`[KeeperHub] ${e.message}`);
  }
  // Opt-in fallback: send the same transaction, already checked and signed by the Security Agent, through the RPC
  if (keeperError && process.env.BROADCAST_FALLBACK?.trim().toLowerCase() === "direct") {
    log("[Executor] FALLBACK: KeeperHub did not send it, and BROADCAST_FALLBACK=direct is set, so the same signed transaction goes through the Base Sepolia RPC");
    try {
      await provider.broadcastTransaction(signedTx);
    } catch (e: any) {
      log(`[Executor] The RPC did not accept it: ${explain(e)}`);
    }
  }

  // Only the chain decides whether the trade happened, whatever KeeperHub reported.
  log(`[Executor] Waiting for ${txHash} on Base Sepolia...`);
  const receipt = await waitForReceipt(provider, txHash);
  if (!receipt) {
    throw new Error(`SWAP_UNCONFIRMED: ${txHash} is not on-chain yet. ${keeperError || "It may still confirm later, so check BaseScan before trying again."}`);
  }

  signer.markUsed(signed.chainId, signed.nonce);

  const filled = receipt.status === 1;
  const received = filled ? usdcReceived(receipt, wallet) : 0n;
  const vsQuoteBps = filled ? Number(((received - quote.amountOut) * 10_000n) / quote.amountOut) : 0;
  if (filled) {
    log(`[Executor] Swap confirmed: ${formatEther(amountInWei)} ETH for ${formatUnits(received, 6)} USDC. https://sepolia.basescan.org/tx/${txHash}`);
  } else {
    log(`[Executor] Swap reverted on-chain, only the network fee was spent: ${txHash}`);
  }

  // The swap has already happened, so a failure below is reported without hiding the trade.
  try {
    await recordOutcome(decision.decisionHash, filled, vsQuoteBps, ctx);
    log(`[Executor] Outcome recorded on the ReputationLedger (${vsQuoteBps} bps against the quote)`);
  } catch (e: any) {
    log(`[Executor] WARNING: the outcome was NOT recorded on the ReputationLedger: ${explain(e)}`);
  }
  try {
    await write0GLog({
      agentId: "executor-001",
      event: filled ? "swap_executed" : "swap_reverted",
      data: { txHash, amountIn: amountInWei.toString(), usdcReceived: received.toString(), vsQuoteBps, workflowId, auditTrail, sessionId: ctx.sessionId },
    });
  } catch (e: any) {
    log(`[Executor] WARNING: the trade was NOT logged to 0G: ${explain(e)}`);
  }

  if (!filled) throw new Error(`SWAP_REVERTED: ${txHash}`);
  return { txHash, amountInWei, usdcReceived: received, vsQuoteBps };
}
