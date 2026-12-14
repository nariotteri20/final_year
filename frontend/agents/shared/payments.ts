// Agent-to-agent payments: real USDC transfers on Base Sepolia, signed through the Security Agent.
// This replaces the old x402 client, which signed a message but never moved any money.
import { Contract, formatUnits } from "ethers";
import { CONTRACTS, getSigner, security, type AgentId, type Context } from "../security";
import { baseProvider } from "./uniswap-client";

const USDC_ABI = ["function transfer(address to,uint256 amount) returns (bool)", "function balanceOf(address) view returns (uint256)"];

export async function payAgent(to: AgentId, amount: bigint, ctx: Context): Promise<string> {
  const wallet = security().policy.agents[to]?.wallet;
  if (!wallet) throw new Error(`SECURITY_CONFIG: no wallet address set for ${to}`);
  const signer = getSigner("orchestrator-001", await baseProvider(), { ctx });
  const usdc = new Contract(CONTRACTS.USDC, USDC_ABI, signer);
  const balance: bigint = await usdc.balanceOf(await signer.getAddress());
  if (balance < amount) {
    throw new Error(`PAYMENT_FAILED: the orchestrator wallet has ${formatUnits(balance, 6)} test USDC and needs ${formatUnits(amount, 6)}. Get some at https://faucet.circle.com`);
  }
  const tx = await usdc.transfer(wallet, amount);
  const receipt = await tx.wait(1, 90_000);
  if (receipt?.status !== 1) throw new Error(`PAYMENT_FAILED: ${tx.hash} was not confirmed`);
  return tx.hash;
}
