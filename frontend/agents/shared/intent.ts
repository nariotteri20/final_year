// Turns untrusted text into a few safe values. Nothing here can raise a limit:
// the size is capped again by Risk Guard, the orchestrator and the Security Agent.
import { parseEther } from "ethers";

export const DEFAULT_SIZE = parseEther("0.005");

export interface Intent { supported: boolean; reason: string; amountWei: bigint }

/** Reads the trade size from the user's strategy. Only ETH -> USDC is supported. */
export function parseIntent(strategy: string): Intent {
  const s = strategy.toLowerCase();
  const intoEth =
    /\busdc\b\s*(?:to|for|into|->|→)\s*(?:[\d.]+\s*)?w?eth\b/.test(s) ||
    /\b(?:buy|long|accumulate)\s+(?:[\d.]+\s*)?w?eth\b(?!\s+(?:of|worth of|for)\s+usdc)/.test(s) ||
    /\bsell\s+(?:[\d.]+\s*)?usdc\b/.test(s);
  if (intoEth) {
    return { supported: false, reason: "this version can only swap ETH into USDC, and the strategy asks to buy ETH", amountWei: 0n };
  }
  const m = s.match(/(?<![\d.,-])(\d{1,9}(?:\.\d{1,18})?)\s*w?eth\b/);
  const amountWei = m ? parseEther(m[1]) : DEFAULT_SIZE;
  if (amountWei <= 0n) return { supported: false, reason: "the trade size is zero", amountWei: 0n };
  return { supported: true, reason: m ? `size from the strategy: ${m[1]} ETH` : "no size given, using 0.005 ETH", amountWei };
}

export interface Verdict { yes: boolean; confidence: number; reason: string }

/** Reads the AI's answer strictly. Missing, repeated or odd fields count as NO with 0 confidence. */
export function parseVerdict(text: string): Verdict {
  const recs = [...text.matchAll(/^\W*RECOMMENDATION\W+(YES|NO)\b/gim)];
  const confs = [...text.matchAll(/^\W*CONFIDENCE\W+(\d{1,3})\b(?!\.\d)/gim)];
  const reason = (text.match(/^\W*REASON\W+(.+)$/im)?.[1] ?? "").slice(0, 300);
  const n = confs.length === 1 ? Number(confs[0][1]) : NaN;
  if (recs.length !== 1 || !(n >= 0 && n <= 100)) return { yes: false, confidence: 0, reason: "the AI answer was not in the expected format" };
  return { yes: recs[0][1].toUpperCase() === "YES", confidence: n, reason };
}

export const minBig = (...v: bigint[]) => v.reduce((a, b) => (b < a ? b : a));
