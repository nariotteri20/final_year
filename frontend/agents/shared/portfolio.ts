// Executor holdings, read from the chain.
import { Contract, parseEther } from "ethers";
import { CONTRACTS, security } from "../security";
import { baseProvider, bestQuote } from "./uniswap-client";
import { write0GKV } from "./zero-g-client";

const BALANCE_ABI = ["function balanceOf(address) view returns (uint256)"];

export interface Portfolio {
  wallet: string;
  ethWei: string;
  usdcUnits: string;
  /** Share of the wallet held in USDC, the asset this pipeline buys. Rises with every trade. */
  exposurePct: number;
  block: number;
}

/** Exposure from raw balances. `usdcPerEth` is USDC base units per 1 ETH. */
export function exposurePct(ethWei: bigint, usdcUnits: bigint, usdcPerEth: bigint): number {
  const ethValue = (ethWei * usdcPerEth) / 10n ** 18n;
  const total = ethValue + usdcUnits;
  return total === 0n ? 0 : Number((usdcUnits * 10_000n) / total) / 100;
}

export async function readPortfolio(): Promise<Portfolio> {
  const wallet = security().policy.agents["executor-001"].wallet;
  if (!wallet) throw new Error("MISSING_VALUE: EXECUTOR_WALLET is not set");
  const provider = await baseProvider();
  const balance = (token: string): Promise<bigint> => new Contract(token, BALANCE_ABI, provider).balanceOf(wallet);
  const [eth, weth, usdc, quote, block] = await Promise.all([
    provider.getBalance(wallet), balance(CONTRACTS.WETH), balance(CONTRACTS.USDC), bestQuote(parseEther("0.01")), provider.getBlockNumber(),
  ]);
  return {
    wallet,
    ethWei: (eth + weth).toString(),
    usdcUnits: usdc.toString(),
    exposurePct: exposurePct(eth + weth, usdc, quote.amountOut * 100n),
    block,
  };
}

/** Called after every confirmed trade. */
export async function savePortfolio(lastTx: string): Promise<{ portfolio: Portfolio; txHash: string }> {
  const portfolio = await readPortfolio();
  const { txHash } = await write0GKV({ key: "portfolio:state", value: { ...portfolio, lastTx, ts: Date.now() } });
  return { portfolio, txHash };
}
