// Deploys both contracts, registers the four agents and lets the executor write to the ledger.
// Scores start at zero: nothing is seeded.
const hre = require("hardhat");
const { ethers } = hre;

const AGENTS = [
  ["orchestrator-001", "ORCHESTRATOR_WALLET", "orchestrator", "Orchestrator-001", ["coordination"]],
  ["research-001", "RESEARCH_WALLET", "research", "Research-001", ["market-data", "0g-compute"]],
  ["risk-guard-001", "RISK_WALLET", "risk-guard", "RiskGuard-001", ["risk-rules"]],
  ["executor-001", "EXECUTOR_WALLET", "executor", "Executor-001", ["uniswap-v3", "keeperhub"]],
];

async function main() {
  const { chainId } = await ethers.provider.getNetwork();
  if (chainId !== 84532n) throw new Error(`Refusing to deploy to chain ${chainId}: only Base Sepolia (84532) is allowed`);
  const missing = AGENTS.map((a) => a[1]).filter((n) => !ethers.isAddress(process.env[n] ?? ""));
  if (missing.length) throw new Error(`Set these in frontend/.env first: ${missing.join(", ")}`);
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("no deployer key in frontend/.env");
  console.log("Deploying from", deployer.address);

  const registry = await ethers.deployContract("AgentRegistry");
  await registry.waitForDeployment();
  const ledger = await ethers.deployContract("ReputationLedger");
  await ledger.waitForDeployment();

  for (const [id, envName, type, name, skills] of AGENTS) {
    await (await registry.registerAgent(ethers.id(id), process.env[envName], name, type, skills)).wait();
    console.log("Registered", id);
  }
  await (await ledger.addWriter(process.env.EXECUTOR_WALLET)).wait();

  console.log("\nPut these two lines in frontend/.env:");
  console.log(`AGENT_REGISTRY_ADDRESS=${registry.target}`);
  console.log(`REPUTATION_LEDGER_ADDRESS=${ledger.target}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
