// Fixed security policy. Nothing here is read from LLM output, market data or on-chain state.
// Wallet addresses come from .env once, then the whole object is frozen.
import { getAddress, isAddress, parseEther, parseUnits } from "ethers";

export const BASE_SEPOLIA = 84532;
export const OG_GALILEO = 16602;

export const CONTRACTS = Object.freeze({
  WETH: "0x4200000000000000000000000000000000000006",
  USDC: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  SWAP_ROUTER: "0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4", // Uniswap SwapRouter02
  QUOTER: "0xC5290058841028F1614F3A6F0F5816cAd0df5E27", // Uniswap QuoterV2
  OG_FLOW: "0x22E03a6A89B950F1c82ec5e74F8eCa321a105296",
  OG_LEDGER: "0xE70830508dAc0A97e6c087c75f402f9Be669E406",
  OG_INFERENCE: "0xa79F4c8311FF93C06b8CfB403690cc987c93F91E",
});

// 0G Compute chat providers the Research agent may fund and query.
export const COMPUTE_PROVIDERS: readonly string[] = Object.freeze([
  "0x66b17E6C4E736B66A32Bda6B55820E117C8421bf", // glm-5.3-flash
  "0xd6269e257761705B9e442E59794703762DFcC940", // qwen3-omni-flash
  "0x148526350e7C43DB975Dd85727DF2130A5604222", // 0GM-1.0-35B-A3B
]);

export type AgentId =
  | "orchestrator-001"
  | "research-001"
  | "risk-guard-001"
  | "executor-001"
  | "storage-001" // signs 0G storage writes (deployer key, or the research key when STORAGE_PAYER=research)
  | "admin-001"; // signs onboarding writes (deployer key)

export type Asset = "ETH" | "USDC" | "OG" | "OG_CREDIT";

export type ActionKind =
  | "run" // start work; no signature
  | "swap"
  | "pay"
  | "approve"
  | "native_transfer"
  | "ledger_write"
  | "registry_write"
  | "storage_write"
  | "compute_deposit"
  | "compute_transfer"
  | "compute_ack"
  | "sign_compute"
  | "sign_typed"
  | "unknown";

export interface Action {
  kind: ActionKind;
  chainId?: number;
  contract?: string;
  asset?: Asset;
  amount?: bigint;
  recipient?: string;
  spender?: string;
  tokenOut?: string;
  poolFee?: number;
  minOut?: bigint;
  maxFee?: bigint; // gasLimit * max gas price
  detail?: string;
}

export interface Limit {
  perTx: bigint;
  perDay: bigint;
  reviewAbove?: bigint;
}

export interface AgentPolicy {
  id: AgentId;
  role: string;
  wallet: string | null;
  actions: readonly ActionKind[];
  callsPerMinute: number;
  limits: Readonly<Partial<Record<Asset, Limit>>>;
}

export interface Policy {
  chains: Readonly<Record<number, { name: string; maxFee: bigint }>>;
  agents: Readonly<Record<string, AgentPolicy>>;
  contracts: Readonly<Partial<Record<ActionKind, readonly string[]>>>;
  payees: readonly string[];
  spenders: readonly string[];
  tokensOut: readonly string[];
  computeProviders: readonly string[];
  maxSlippageBps: number;
  pauseAfterViolations: number;
  violationWindowMs: number;
  reviewTtlMs: number;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value as object).forEach(deepFreeze);
  }
  return value;
}

/** STORAGE_PAYER=research: the Research wallet pays for 0G records. Anything else: the deployer wallet. */
export const storagePaidByResearch = () => process.env.STORAGE_PAYER?.trim().toLowerCase() === "research";

export function buildPolicy(env: Record<string, string | undefined>): Policy {
  const addr = (name: string): string | null => {
    const v = env[name]?.trim();
    if (!v) return null;
    if (!isAddress(v)) throw new Error(`SECURITY_CONFIG: ${name} is not a valid address`);
    return getAddress(v);
  };
  const list = (...v: (string | null)[]) => v.filter((x): x is string => !!x);

  const research = addr("RESEARCH_WALLET");
  const risk = addr("RISK_WALLET");
  const executor = addr("EXECUTOR_WALLET");
  const deployer = addr("DEPLOYER_WALLET");

  return deepFreeze<Policy>({
    chains: {
      [BASE_SEPOLIA]: { name: "Base Sepolia", maxFee: parseEther("0.002") },
      [OG_GALILEO]: { name: "0G Galileo testnet", maxFee: parseEther("0.6") },
    },
    agents: {
      "orchestrator-001": {
        id: "orchestrator-001",
        role: "orchestrator",
        wallet: addr("ORCHESTRATOR_WALLET"),
        actions: ["run", "pay"],
        callsPerMinute: 12,
        limits: { USDC: { perTx: parseUnits("0.01", 6), perDay: parseUnits("0.5", 6) } },
      },
      "research-001": {
        id: "research-001",
        role: "research",
        wallet: research,
        actions: ["run", "sign_compute", "compute_deposit", "compute_transfer", "compute_ack"],
        callsPerMinute: 30,
        limits: {
          OG: { perTx: parseEther("3"), perDay: parseEther("3") },
          // moves credit already deposited in the 0G ledger to an allowlisted provider
          OG_CREDIT: { perTx: parseEther("2.5"), perDay: parseEther("3") },
        },
      },
      "risk-guard-001": {
        id: "risk-guard-001",
        role: "risk-guard",
        wallet: risk,
        actions: ["run"],
        callsPerMinute: 10,
        limits: {},
      },
      "executor-001": {
        id: "executor-001",
        role: "executor",
        wallet: executor,
        actions: ["run", "swap", "ledger_write"],
        callsPerMinute: 10,
        limits: {
          ETH: { perTx: parseEther("0.01"), perDay: parseEther("0.05"), reviewAbove: parseEther("0.005") },
        },
      },
      "storage-001": {
        id: "storage-001",
        role: "storage-writer",
        wallet: storagePaidByResearch() ? research : deployer,
        actions: ["storage_write"],
        callsPerMinute: 30,
        limits: { OG: { perTx: parseEther("0.01"), perDay: parseEther("1") } },
      },
      "admin-001": {
        id: "admin-001",
        role: "onboarding-admin",
        wallet: deployer,
        actions: ["registry_write"],
        callsPerMinute: 10,
        limits: {},
      },
    },
    contracts: {
      swap: [CONTRACTS.SWAP_ROUTER],
      pay: [CONTRACTS.USDC],
      approve: [CONTRACTS.USDC, CONTRACTS.WETH],
      ledger_write: list(addr("REPUTATION_LEDGER_ADDRESS")),
      registry_write: list(addr("AGENT_REGISTRY_ADDRESS")),
      storage_write: [CONTRACTS.OG_FLOW],
      compute_deposit: [CONTRACTS.OG_LEDGER],
      compute_transfer: [CONTRACTS.OG_LEDGER],
      compute_ack: [CONTRACTS.OG_INFERENCE],
    },
    payees: list(research, risk, executor),
    spenders: [CONTRACTS.SWAP_ROUTER],
    tokensOut: [CONTRACTS.USDC],
    computeProviders: [...COMPUTE_PROVIDERS],
    maxSlippageBps: 300,
    pauseAfterViolations: 3,
    violationWindowMs: 60 * 60_000,
    reviewTtlMs: 10 * 60_000,
  });
}
