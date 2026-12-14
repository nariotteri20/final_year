// Fails if any file other than the vault can reach a signing key.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";

const ROOT = path.resolve(__dirname, "../../../..");
const SKIP = new Set(["node_modules", ".next", ".git", "dist", "artifacts", "cache", "lib-foundry"]);
const ALLOWED = new Set([
  "frontend/agents/security/vault.ts",
  "frontend/agents/security/setup-wallets.ts", // creates new keys into .env, never signs
  "contracts/hardhat.config.cjs", // one-time contract deployment
  "contracts/script/Deploy.s.sol",
]);
const FORBIDDEN = /PRIVATE_KEY|MASTER_SEED|new\s+(ethers\.)?Wallet\s*\(|HDNodeWallet|SigningKey|fromPhrase|createRandom\s*\(|openSigner\s*\(/;

function* files(dir: string): Generator<string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(full);
    else if (/\.(ts|tsx|js|cjs|mjs|sol|ps1)$/.test(e.name)) yield full;
  }
}

test("only the owner's command line can approve, resume or unpause", () => {
  const bad: string[] = [];
  for (const f of files(path.join(ROOT, "frontend"))) {
    const rel = path.relative(ROOT, f).replace(/\\/g, "/");
    if (rel.startsWith("frontend/agents/security/tests/") || /security\/(cli|security-agent)\.ts$/.test(rel)) continue;
    if (/\.(resolveReview|resume|unpause)\b|FileStateStore\([^)]*\)\.update/.test(fs.readFileSync(f, "utf-8"))) bad.push(rel);
  }
  assert.deepEqual(bad, []);
});

test("only the vault reads private keys", () => {
  const bad: string[] = [];
  let scanned = 0;
  for (const f of files(ROOT)) {
    const rel = path.relative(ROOT, f).replace(/\\/g, "/");
    if (ALLOWED.has(rel) || rel.startsWith("contracts/lib/") || rel.startsWith("frontend/agents/security/tests/")) continue;
    if (rel === "frontend/agents/security/index.ts") continue; // calls openSigner, checked below
    scanned++;
    if (FORBIDDEN.test(fs.readFileSync(f, "utf-8"))) bad.push(rel);
  }
  assert.ok(scanned > 40, `only ${scanned} files scanned`);
  assert.deepEqual(bad, []);
  const index = fs.readFileSync(path.join(ROOT, "frontend/agents/security/index.ts"), "utf-8");
  assert.equal(/PRIVATE_KEY|MASTER_SEED|new\s+Wallet/.test(index), false);
});
