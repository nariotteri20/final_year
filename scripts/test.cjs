// npm test            rules, limits and bypass checks (offline)
// npm run test:fork   a whole trade on a local copy of Base Sepolia (needs internet)
const { spawnSync } = require("child_process");
const dir = "frontend/agents/security/tests/";
const files = process.argv[2] === "fork" ? ["fork.test.ts"] : ["security.test.ts", "agents.test.ts", "decode.test.ts", "no-bypass.test.ts"];
const run = spawnSync(process.execPath, ["--test", "--test-reporter=spec", "-r", "ts-node/register", ...files.map((f) => dir + f)], {
  stdio: "inherit",
  env: { ...process.env, TS_NODE_PROJECT: "frontend/agents/tsconfig.json" },
});
process.exit(run.status ?? 1);
