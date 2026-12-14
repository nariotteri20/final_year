// Real Uniswap v3 quotes and swaps on Base Sepolia, straight from Uniswap's own contracts.
// (The old version asked the Trading API for a Base mainnet quote and signed it for Sepolia.)
import { Contract, Interface, JsonRpcProvider } from "ethers";
import { BASE_SEPOLIA, CONTRACTS } from "../security/policy";
import { ROUTER_ABI } from "../security/decode";
import { requireEnv } from "./env";

const FEES = [100, 500, 3000, 10000];
const QUOTER_ABI = [
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)",
];

let cached: JsonRpcProvider | null = null;

/** Provider for RPC_URL. Throws if that RPC is not Base Sepolia. */
export async function baseProvider(): Promise<JsonRpcProvider> {
  if (!cached) {
    const p = new JsonRpcProvider(requireEnv("RPC_URL"));
    const id = Number(BigInt(await p.send("eth_chainId", [])));
    if (id !== BASE_SEPOLIA) {
      p.destroy();
      throw new Error(`WRONG_NETWORK: RPC_URL is chain ${id}, but only Base Sepolia (${BASE_SEPOLIA}) is allowed`);
    }
    cached = p;
  }
  return cached;
}

/** USDC received for `amountIn` wei of ETH in one fee pool. */
export async function quotePool(amountIn: bigint, fee: number): Promise<bigint> {
  const quoter = new Contract(CONTRACTS.QUOTER, QUOTER_ABI, await baseProvider());
  const r = await quoter.quoteExactInputSingle.staticCall({
    tokenIn: CONTRACTS.WETH, tokenOut: CONTRACTS.USDC, amountIn, fee, sqrtPriceLimitX96: 0n,
  });
  return r.amountOut;
}

export async function bestQuote(amountIn: bigint): Promise<{ fee: number; amountOut: bigint }> {
  const quotes = await Promise.all(FEES.map(async (fee) => ({ fee, amountOut: await quotePool(amountIn, fee).catch(() => 0n) })));
  const best = quotes.reduce((a, b) => (b.amountOut > a.amountOut ? b : a));
  if (best.amountOut === 0n) throw new Error("UNISWAP_ERROR: no Base Sepolia WETH/USDC pool returned a quote");
  return best;
}

export function buildSwap(p: { amountIn: bigint; fee: number; minOut: bigint; recipient: string }) {
  const data = new Interface(ROUTER_ABI).encodeFunctionData("exactInputSingle", [{
    tokenIn: CONTRACTS.WETH, tokenOut: CONTRACTS.USDC, fee: p.fee, recipient: p.recipient,
    amountIn: p.amountIn, amountOutMinimum: p.minOut, sqrtPriceLimitX96: 0n,
  }]);
  return { to: CONTRACTS.SWAP_ROUTER, data, value: p.amountIn, chainId: BASE_SEPOLIA };
}
