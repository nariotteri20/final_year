// Entry point for the rest of the app: one shared Security Agent and guarded signers.
import type { Provider } from "ethers";
import { loadEnv } from "../shared/env";
import { FileAuditLog } from "./audit";
import { type AgentId, type Action, buildPolicy } from "./policy";
import { SecurityAgent } from "./security-agent";
import type { GuardedSigner, GuardedSignerOptions } from "./signer";
import { FileStateStore, stateDir } from "./state";
import { openSigner } from "./vault";

export { SecurityError, type Context, type Decision } from "./security-agent";
export { CONTRACTS, BASE_SEPOLIA, OG_GALILEO, COMPUTE_PROVIDERS, type Action, type AgentId } from "./policy";
export { createOnboardingKey } from "./vault";

let instance: SecurityAgent | null = null;

export function security(): SecurityAgent {
  if (!instance) {
    loadEnv();
    const dir = stateDir();
    instance = new SecurityAgent({
      policy: buildPolicy(process.env),
      store: new FileStateStore(dir),
      audit: new FileAuditLog(dir),
      envKilled: () => /^(1|true|on)$/i.test(process.env.KILL_SWITCH ?? ""),
      anchor: async (sessionId, entries) => {
        // Loaded here because the 0G client itself signs through the Security Agent.
        const { write0GLog } = await import("../shared/zero-g-client");
        const { txHash } = await write0GLog({ agentId: "security-001", event: "security_decisions", data: { sessionId, entries }, waitForUpload: true });
        return txHash;
      },
    });
  }
  return instance;
}

export function getSigner(
  agentId: AgentId,
  provider: Provider | null,
  opts: Omit<GuardedSignerOptions, "quote"> = {}
): GuardedSigner {
  return openSigner(security(), agentId, provider, {
    ...opts,
    quote: async (a: Action) => {
      const { quotePool } = await import("../shared/uniswap-client");
      return quotePool(a.amount!, a.poolFee!);
    },
  });
}
