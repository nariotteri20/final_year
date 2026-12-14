// Started as a separate process by security.test.ts to race for the same budget.
import { parseEther } from "ethers";
import { FileAuditLog } from "../audit";
import { BASE_SEPOLIA, CONTRACTS, buildPolicy } from "../policy";
import { SecurityAgent } from "../security-agent";
import { FileStateStore } from "../state";

const [dir, executor] = process.argv.slice(2);
const security = new SecurityAgent({
  policy: buildPolicy({ EXECUTOR_WALLET: executor }),
  store: new FileStateStore(dir),
  audit: new FileAuditLog(dir),
  anchor: async () => "",
});
security
  .authorize("executor-001", {
    kind: "swap", chainId: BASE_SEPOLIA, contract: CONTRACTS.SWAP_ROUTER, asset: "ETH", amount: parseEther("0.005"),
    recipient: executor, tokenOut: CONTRACTS.USDC, minOut: 1n, maxFee: 0n,
  })
  .then((d) => console.log(d.code));
