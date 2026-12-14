// A whole trade session on a local copy of Base Sepolia.
// REAL: the agents, Security Agent, signatures, Uniswap contracts and pool, USDC, our two contracts.
// REPLACED, because they need funded accounts or keys: the AI answer, 0G storage, and KeeperHub
// (its broadcast is sent to the local chain instead).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcess } from "child_process";
import { randomBytes } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Contract, HDNodeWallet, JsonRpcProvider, Mnemonic, Wallet, id, parseEther, toBeHex } from "ethers";

const CONTRACTS_DIR = path.resolve(__dirname, "../../../../contracts");
const HARDHAT = path.join(CONTRACTS_DIR, "node_modules/hardhat/internal/cli/cli.js");
const RPC = "http://127.0.0.1:8546";
const ERC20 = ["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"];

let node: ChildProcess;
let rpc: JsonRpcProvider;
let main: typeof import("../../orchestrator").main;
let sec: typeof import("../index");
let aiAnswer = "RECOMMENDATION: YES\nREASON: stable price\nCONFIDENCE: 85";
const stored: string[] = [];

before(async () => {
  const seed = randomBytes(32).toString("hex");
  const keys = { RESEARCH: Wallet.createRandom(), RISK: Wallet.createRandom(), EXECUTOR: Wallet.createRandom(), DEPLOYER: Wallet.createRandom() };
  for (const [role, w] of Object.entries(keys)) {
    process.env[`${role}_PRIVATE_KEY`] = w.privateKey;
    process.env[`${role}_WALLET`] = w.address;
  }
  process.env.AGENT_MASTER_SEED = seed;
  process.env.ORCHESTRATOR_WALLET = HDNodeWallet.fromMnemonic(Mnemonic.fromEntropy(`0x${seed}`), "m/44'/60'/0'/0/0").address;
  process.env.AXIOM_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "axiom-fork-"));
  process.env.RPC_URL = RPC;
  process.env.KEEPERHUB_API_KEY = "local-test";
  process.env.KILL_SWITCH = "";

  const env = { ...process.env, FORK_URL: "https://sepolia.base.org" };
  node = spawn(process.execPath, [HARDHAT, "node", "--port", "8546"], { cwd: CONTRACTS_DIR, env, stdio: "ignore" });
  rpc = new JsonRpcProvider(RPC, 84532, { staticNetwork: true });
  for (let i = 0; ; i++) {
    try { await rpc.send("eth_chainId", []); break; } catch (e) { if (i > 90) throw e; await new Promise((r) => setTimeout(r, 1_000)); }
  }

  for (const name of ["DEPLOYER", "EXECUTOR", "ORCHESTRATOR"]) {
    await rpc.send("hardhat_setBalance", [process.env[`${name}_WALLET`], toBeHex(parseEther("0.05"))]);
  }
  const out = execFileSync(process.execPath, [HARDHAT, "run", "scripts/deploy-all.cjs", "--network", "baseSepolia"], { cwd: CONTRACTS_DIR, env, encoding: "utf-8" });
  for (const [, k, v] of out.matchAll(/^(\w+_ADDRESS)=(0x\w+)$/gm)) process.env[k] = v;

  // Agent modules read .env, so they load only after the test values are set.
  sec = await import("../index");
  // Test USDC for the orchestrator, borrowed from the Uniswap pool on the local copy.
  const pool = "0x46880b404CD35c165EDdefF7421019F8dD25F4Ad";
  await rpc.send("hardhat_impersonateAccount", [pool]);
  await rpc.send("hardhat_setBalance", [pool, toBeHex(parseEther("1"))]);
  const data = new Contract(sec.CONTRACTS.USDC, ERC20).interface.encodeFunctionData("transfer", [process.env.ORCHESTRATOR_WALLET, 1_000_000n]);
  await rpc.waitForTransaction(await rpc.send("eth_sendTransaction", [{ from: pool, to: sec.CONTRACTS.USDC, data }]));

  const og: any = await import("../../shared/zero-g-client");
  const save = async (p: any) => { stored.push(p.event ?? p.key); return { txHash: id(String(stored.length)), nodeUrl: "" }; };
  og.write0GKV = save;
  og.write0GLog = save;
  const ai: any = await import("../../research/compute-inference");
  ai.runDecentralizedInference = async () => ({ response: aiAnswer, providerAddress: "test", model: "test", verified: false });
  const keeper: any = await import("../../shared/keeperhub-client");
  keeper.registerBroadcast = async (_: string, signed: string) => { await rpc.broadcastTransaction(signed); return "test-workflow"; };
  keeper.executeWorkflow = async () => "test-execution";
  keeper.waitForExecution = async () => [];
  // Market data is live in production. Fixed here so the test does not depend on rate limits.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => {
    if (String(url).includes("coingecko")) return Response.json({ ethereum: { usd: 3000, usd_24h_change: 1 } });
    if (String(url).includes("llama.fi")) return Response.json(1e9);
    return realFetch(url, init);
  }) as any;

  const { FileStateStore } = await import("../state");
  new FileStateStore(process.env.AXIOM_STATE_DIR!).init();
  ({ main } = await import("../../orchestrator"));
}, { timeout: 240_000 });

after(() => { node?.kill(); rpc?.destroy(); setTimeout(() => process.exit(), 500).unref(); });

const usdc = (wallet: string): Promise<bigint> => new Contract(sec.CONTRACTS.USDC, ERC20, rpc).balanceOf(wallet);
const executor = () => process.env.EXECUTOR_WALLET!;

test("a small trade really swaps ETH for USDC", { timeout: 120_000 }, async () => {
  const before = await usdc(executor());
  const r = await main("Swap 0.002 ETH to USDC if the price is stable");
  assert.equal(r.status, "executed", r.reason);
  assert.equal((await rpc.getTransactionReceipt(r.txHash!))!.status, 1);
  assert.ok((await usdc(executor())) - before > 1_000_000n, "more than 1 USDC arrived");
  assert.equal(await usdc(process.env.RESEARCH_WALLET!), 5_000n);
  assert.equal(await usdc(process.env.RISK_WALLET!), 3_000n);
  assert.ok(stored.includes("security_decisions") && stored.includes("portfolio:state"));

  const ledger = new Contract(process.env.REPUTATION_LEDGER_ADDRESS!, [
    "function getReputation(bytes32) view returns (tuple(uint256 totalDecisions,uint256 correctDecisions,uint256 accuracyBps,uint8 tier,uint256 lastUpdated))",
  ], rpc);
  const rep = await ledger.getReputation(id("executor-001"));
  assert.equal(rep.totalDecisions, 1n);
  assert.equal(rep.correctDecisions, 1n);
});

test("a larger trade waits for the owner, then runs", { timeout: 120_000 }, async () => {
  const r = await main("Swap 0.006 ETH to USDC", (line) => {
    const rid = line.match(/approve (\w+)$/)?.[1];
    if (rid) void sec.security().resolveReview(rid, true);
  });
  assert.equal(r.status, "executed", r.reason);
});

test("an AI answer of NO stops the trade", { timeout: 60_000 }, async () => {
  aiAnswer = "RECOMMENDATION: NO\nREASON: crash\nCONFIDENCE: 90";
  const before = await rpc.getTransactionCount(executor());
  assert.equal((await main("Swap 0.002 ETH to USDC")).status, "rejected");
  assert.equal(await rpc.getTransactionCount(executor()), before);
});

test("the kill switch stops everything", { timeout: 60_000 }, async () => {
  await sec.security().kill("test");
  assert.equal((await main("Swap 0.002 ETH to USDC")).status, "blocked");
});
