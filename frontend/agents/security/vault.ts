// The only file allowed to read private keys. tests/no-bypass.test.ts fails if any other file does.
// It hands out GuardedSigner objects, never keys or ethers Wallets.
import { HDNodeWallet, Mnemonic, Wallet, type Provider } from "ethers";
import { loadEnv } from "../shared/env";
import type { AgentId } from "./policy";
import type { SecurityAgent } from "./security-agent";
import { GuardedSigner, type GuardedSignerOptions } from "./signer";
import { storagePaidByResearch } from "./policy";

loadEnv();

const KEY_ENV: Partial<Record<AgentId, string>> = {
  "research-001": "RESEARCH_PRIVATE_KEY",
  "risk-guard-001": "RISK_PRIVATE_KEY",
  "executor-001": "EXECUTOR_PRIVATE_KEY",
  "storage-001": "DEPLOYER_PRIVATE_KEY",
  "admin-001": "DEPLOYER_PRIVATE_KEY",
};

function loadWallet(agentId: AgentId): Wallet {
  if (agentId === "orchestrator-001") {
    const seed = process.env.AGENT_MASTER_SEED?.trim();
    if (!seed) throw new Error("MISSING_VALUE: AGENT_MASTER_SEED is not set");
    const hex = seed.replace(/^0x/, "");
    const mnemonic = /^[0-9a-fA-F]{64}$/.test(hex) ? Mnemonic.fromEntropy(`0x${hex}`) : Mnemonic.fromPhrase(seed);
    return new Wallet(HDNodeWallet.fromMnemonic(mnemonic, "m/44'/60'/0'/0/0").privateKey);
  }
  // STORAGE_PAYER=research lets the Research wallet pay for 0G records instead of the deployer
  const name = agentId === "storage-001" && storagePaidByResearch() ? "RESEARCH_PRIVATE_KEY" : KEY_ENV[agentId];
  const key = name && process.env[name]?.trim();
  if (!key) throw new Error(`MISSING_VALUE: no key configured for ${agentId}`);
  try {
    return new Wallet(key);
  } catch {
    throw new Error(`SECURITY_CONFIG: ${name} is not a valid private key`); // never include the value
  }
}

export function openSigner(
  security: SecurityAgent,
  agentId: AgentId,
  provider: Provider | null,
  opts: GuardedSignerOptions
): GuardedSigner {
  const wallet = loadWallet(agentId);
  const expected = security.policy.agents[agentId]?.wallet;
  if (!expected || expected.toLowerCase() !== wallet.address.toLowerCase()) {
    throw new Error(`SECURITY_CONFIG: the key for ${agentId} does not match its registered wallet address in .env`);
  }
  return new GuardedSigner(agentId, wallet, security, provider, opts);
}

/** New random key for an onboarded third-party agent. Not related to any Axiom key. */
export function createOnboardingKey(): { address: string; privateKey: string } {
  const w = Wallet.createRandom();
  return { address: w.address, privateKey: w.privateKey };
}
