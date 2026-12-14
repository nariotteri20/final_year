// Risk Guard: fixed trading rules. It can lower the trade size or refuse; it can never raise a limit.
import { formatEther, formatUnits, parseEther } from "ethers";
import type { Verdict } from "../shared/intent";
import { readPortfolio } from "../shared/portfolio";
import { write0GKV } from "../shared/zero-g-client";

export const MIN_CONFIDENCE = 70;

export interface RiskResult { approved: boolean; maxSizeWei: bigint; flags: string[] }

export function assessRisk(v: Pick<Verdict, "yes" | "confidence">, exposurePct: number): RiskResult {
  const flags: string[] = [];
  if (!v.yes) flags.push("RECOMMENDATION_NO");
  if (!(v.confidence >= MIN_CONFIDENCE)) flags.push("LOW_CONFIDENCE");
  if (!(exposurePct <= 50)) flags.push("OVER_EXPOSED");
  return { approved: flags.length === 0, maxSizeWei: parseEther(exposurePct > 20 ? "0.05" : "0.1"), flags };
}

export async function runRiskCheck(params: {
  sessionId: string;
  verdict: Verdict;
  log: (msg: string) => void;
}): Promise<RiskResult> {
  // Read from the chain, so a missed or stale saved state can never hide exposure.
  const p = await readPortfolio();
  params.log(`[Risk Guard] Executor holds ${formatEther(p.ethWei)} ETH and ${formatUnits(p.usdcUnits, 6)} USDC, ${p.exposurePct}% in USDC`);

  const result = assessRisk(params.verdict, p.exposurePct);
  const maxSize = formatEther(result.maxSizeWei);
  params.log(`[Risk Guard] Decision: ${result.approved ? "APPROVED" : `REJECTED (${result.flags.join(", ")})`} | MaxSize: ${maxSize} ETH`);

  await write0GKV({
    key: `risk:assessment:${params.sessionId}`,
    value: { approved: result.approved, maxSize, flags: result.flags, exposurePct: p.exposurePct, ts: Date.now() },
  });
  return result;
}
