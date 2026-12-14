// Run once by the owner: npm run setup-wallets
// Creates new TESTNET wallets and writes the keys to frontend/.env. Keys are never printed,
// and a value that is already set is never changed.
import * as fs from "fs";
import * as path from "path";
import { randomBytes } from "crypto";
import { HDNodeWallet, Mnemonic, Wallet } from "ethers";
import { projectRoot } from "./state";

const file = path.join(projectRoot(), "frontend/.env");
const example = path.join(projectRoot(), ".env.example");

let text = fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : fs.readFileSync(example, "utf-8");
const get = (name: string) => text.match(new RegExp(`^${name}=(.*)$`, "m"))?.[1].trim() ?? "";
const set = (name: string, value: string) => {
  const line = new RegExp(`^${name}=.*$`, "m");
  text = line.test(text) ? text.replace(line, () => `${name}=${value}`) : `${text.trimEnd()}\n${name}=${value}\n`;
};
const secret = (name: string, make: () => string) => {
  if (!get(name)) set(name, make());
  return get(name);
};

const seed = secret("AGENT_MASTER_SEED", () => randomBytes(32).toString("hex"));
const hex = seed.replace(/^0x/, "");
const mnemonic = /^[0-9a-fA-F]{64}$/.test(hex) ? Mnemonic.fromEntropy(`0x${hex}`) : Mnemonic.fromPhrase(seed);
set("ORCHESTRATOR_WALLET", HDNodeWallet.fromMnemonic(mnemonic, "m/44'/60'/0'/0/0").address);
for (const role of ["RESEARCH", "RISK", "EXECUTOR", "DEPLOYER"]) {
  const key = secret(`${role}_PRIVATE_KEY`, () => Wallet.createRandom().privateKey);
  set(`${role}_WALLET`, new Wallet(key).address);
}
secret("ADMIN_TOKEN", () => randomBytes(24).toString("hex"));
secret("ONBOARD_ENCRYPTION_KEY", () => randomBytes(32).toString("hex"));
fs.writeFileSync(file, text, { mode: 0o600 });

console.log(`Saved to ${file}. Never share or commit that file.\n\nAddresses to fund (testnet only):`);
const needs: Record<string, string> = {
  DEPLOYER: "about 0.01 Base Sepolia ETH and 1 test 0G",
  EXECUTOR: "0.05 Base Sepolia ETH",
  ORCHESTRATOR: "0.005 Base Sepolia ETH and 1 test USDC",
  RESEARCH: "3.5 test 0G",
  RISK: "nothing",
};
for (const [role, need] of Object.entries(needs)) console.log(`  ${role.padEnd(13)}${get(`${role}_WALLET`)}  needs ${need}`);
console.log("\nYour admin token for the website is the ADMIN_TOKEN line in that file.");
