// Unit tests for the fixed rules around the agents.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AbiCoder, id, parseEther, zeroPadValue } from "ethers";
import { usdcReceived } from "../../executor";
import { assessRisk } from "../../risk-guard";
import { exposurePct } from "../../shared/portfolio";
import { CONTRACTS } from "../policy";
import { requireAdmin } from "../admin-auth";
import { aiFallbackOn, ruleAnswer } from "../../research";
import { parseVerdict } from "../../shared/intent";

test("Risk Guard rules", () => {
  assert.equal(assessRisk({ yes: true, confidence: 70 }, 50).approved, true);
  assert.deepEqual(assessRisk({ yes: false, confidence: 69 }, 51).flags, ["RECOMMENDATION_NO", "LOW_CONFIDENCE", "OVER_EXPOSED"]);
  assert.equal(assessRisk({ yes: true, confidence: NaN }, 0).approved, false);
  assert.equal(assessRisk({ yes: true, confidence: 90 }, NaN).approved, false);
  assert.equal(assessRisk({ yes: true, confidence: 90 }, 0).maxSizeWei, parseEther("0.1"));
  assert.equal(assessRisk({ yes: true, confidence: 90 }, 30).maxSizeWei, parseEther("0.05"));
});

test("exposure is the USDC share of the wallet", () => {
  assert.equal(exposurePct(parseEther("1"), 3_000_000_000n, 3_000_000_000n), 50);
  assert.equal(exposurePct(0n, 0n, 3_000_000_000n), 0);
  assert.equal(exposurePct(0n, 5n, 3_000_000_000n), 100);
});

test("only real USDC sent to the wallet counts as received", () => {
  const me = "0x00000000000000000000000000000000000000A1";
  const other = "0x00000000000000000000000000000000000000b2";
  const transfer = (address: string, to: string, n: bigint): any => ({
    address,
    topics: [id("Transfer(address,address,uint256)"), zeroPadValue(other, 32), zeroPadValue(to, 32)],
    data: AbiCoder.defaultAbiCoder().encode(["uint256"], [n]),
  });
  const logs = [transfer(CONTRACTS.USDC, me, 7n), transfer(CONTRACTS.USDC, other, 100n), transfer(other, me, 100n)];
  assert.equal(usdcReceived({ logs }, me), 7n);
});

test("the admin token is required", () => {
  const req = (t?: string) => new Request("http://x", { headers: t ? { "x-admin-token": t } : {} });
  delete process.env.ADMIN_TOKEN;
  assert.equal(requireAdmin(req("anything"))?.status, 503);
  process.env.ADMIN_TOKEN = "t".repeat(30);
  assert.equal(requireAdmin(req())?.status, 401);
  assert.equal(requireAdmin(req("wrong"))?.status, 401);
  assert.equal(requireAdmin(req("t".repeat(30))), null);
});

test("the rule-based AI stand-in is off unless AI_FALLBACK=rules, and follows its rule", () => {
  const saved = process.env.AI_FALLBACK;
  delete process.env.AI_FALLBACK;
  assert.equal(aiFallbackOn(), false);
  process.env.AI_FALLBACK = "yes";
  assert.equal(aiFallbackOn(), false);
  process.env.AI_FALLBACK = "rules";
  assert.equal(aiFallbackOn(), true);
  if (saved === undefined) delete process.env.AI_FALLBACK; else process.env.AI_FALLBACK = saved;

  const calm = parseVerdict(ruleAnswer("Swap 0.002 ETH to USDC", 1));
  assert.equal(calm.yes, true);
  assert.ok(calm.confidence >= 70);
  assert.equal(parseVerdict(ruleAnswer("Swap 0.002 ETH to USDC", -4)).yes, false);
  assert.equal(parseVerdict(ruleAnswer("Swap 0.002 ETH to USDC if ETH is above $5000", 0.5)).yes, false);
  assert.equal(parseVerdict(ruleAnswer("Swap 0.002 ETH to USDC if the price is stable", 0.5)).yes, true);
});
