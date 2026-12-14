// Picks the agent with the best on-chain score for a role.
// The on-chain registry is open to everyone, so only agents that are also in the Security Agent's
// own registry, with the same wallet address, can ever be chosen.
import { Contract, id, type Provider } from "ethers";
import { security, type AgentId } from "../security";
import { requireEnv } from "../shared/env";

const REGISTRY_ABI = [
  "function getAgent(bytes32 agentId) view returns (tuple(address agentAddress, string name, string agentType, string[] specializations, address registeredBy, uint256 registeredAt, bool isActive))",
];
const LEDGER_ABI = [
  "function getReputation(bytes32 agentId) view returns (tuple(uint256 totalDecisions, uint256 correctDecisions, uint256 accuracyBps, uint8 tier, uint256 lastUpdated))",
];

export async function selectBestAgent(role: string, provider: Provider): Promise<AgentId> {
  const registry = new Contract(requireEnv("AGENT_REGISTRY_ADDRESS"), REGISTRY_ABI, provider);
  const ledger = new Contract(requireEnv("REPUTATION_LEDGER_ADDRESS"), LEDGER_ABI, provider);

  let best: AgentId | null = null;
  let bestScore = -1;
  for (const agent of Object.values(security().policy.agents)) {
    if (agent.role !== role || !agent.wallet) continue;
    const profile = await registry.getAgent(id(agent.id));
    if (!profile.isActive || profile.agentType !== role || profile.agentAddress.toLowerCase() !== agent.wallet.toLowerCase()) continue;
    const score = Number((await ledger.getReputation(id(agent.id))).accuracyBps);
    if (score > bestScore) {
      best = agent.id;
      bestScore = score;
    }
  }
  if (!best) throw new Error(`AGENT_REGISTRY_ERROR: no approved ${role} agent is active in the on-chain registry with the wallet set in .env`);
  return best;
}
