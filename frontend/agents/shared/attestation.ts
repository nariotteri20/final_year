// Writes trade decisions and measured outcomes to ReputationLedger on Base Sepolia.
// The score measures EXECUTION QUALITY, not profit: did the swap confirm, and how did the amount
// received compare with the quote? predictedDirection is +1 ("this will fill as quoted").
import { Contract, hexlify, id, randomBytes } from "ethers";
import { getSigner, type Context } from "../security";
import { requireEnv } from "./env";
import { baseProvider } from "./uniswap-client";

const REPUTATION_LEDGER_ABI = [
  "function recordDecision(bytes32 agentId, bytes32 decisionHash, uint8 confidence, int8 predictedDirection)",
  "function recordOutcome(bytes32 decisionHash, int8 actualDirection, int256 pnlDeltaBps)",
];

async function ledger(ctx: Context) {
  return new Contract(requireEnv("REPUTATION_LEDGER_ADDRESS"), REPUTATION_LEDGER_ABI, getSigner("executor-001", await baseProvider(), { ctx }));
}

async function confirmed(tx: any): Promise<string> {
  const receipt = await tx.wait(1, 90_000);
  if (receipt?.status !== 1) throw new Error(`LEDGER_WRITE_FAILED: ${tx.hash} was not confirmed`);
  return tx.hash;
}

export async function recordDecision(payload: object, confidence: number, ctx: Context) {
  const decisionHash = id(JSON.stringify(payload) + hexlify(randomBytes(16)));
  const tx = await (await ledger(ctx)).recordDecision(id("executor-001"), decisionHash, confidence, 1);
  return { decisionHash, txHash: await confirmed(tx) };
}

export async function recordOutcome(decisionHash: string, filled: boolean, vsQuoteBps: number, ctx: Context) {
  const tx = await (await ledger(ctx)).recordOutcome(decisionHash, filled ? 1 : -1, vsQuoteBps);
  return confirmed(tx);
}
