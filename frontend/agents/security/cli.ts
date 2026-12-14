// Owner controls: npm run security -- <command>
import * as fs from "fs";
import * as path from "path";
import { loadEnv } from "../shared/env";
import { explain } from "../shared/errors";
import { FileAuditLog } from "./audit";
import { FileStateStore, stateDir } from "./state";
import { security } from "./index";

const HELP = `Usage: npm run security -- <command>

  init                    create the security state (needed once before any trade)
  status                  show the kill switch, paused agents, reviews and 24h spend
  approve <id>            approve a waiting trade
  reject <id>             reject a waiting trade
  kill [reason]           stop every agent now
  resume                  turn the kill switch off
  pause <agent> [reason]  stop one agent
  unpause <agent>         let one agent work again
  unlock                  remove a stale lock left by a crash (stop the app first)
  audit                   check that the local audit log has not been edited
  fund-compute            deposit 3 test 0G for the Research agent's AI requests (needed once)`;

/** Also stores an owner action on 0G. The local log already has it, so a failure is only reported. */
async function anchor(action: string, detail: string) {
  try {
    const { write0GLog } = await import("../shared/zero-g-client");
    const { txHash } = await write0GLog({ agentId: "security-001", event: "owner_action", data: { action, detail } });
    console.log(`Stored on 0G: ${txHash}`);
  } catch (e) {
    console.log(`Kept in the local log only. Not stored on 0G: ${explain(e)}`);
  }
}

async function main() {
  loadEnv();
  const [command, ...args] = process.argv.slice(2);
  const dir = stateDir();
  const store = new FileStateStore(dir);

  switch (command) {
    case "init":
      store.init();
      console.log(`Created ${store.file}`);
      return;
    case "unlock":
      fs.rmSync(store.lock, { force: true });
      console.log("Lock removed");
      return;
    case "audit":
      console.log(`Audit log is intact: ${new FileAuditLog(dir).verify()} entries in ${path.join(dir, "security-audit.jsonl")}`);
      return;
    case "status": {
      const s = store.read();
      console.log(`Kill switch: ${s.killed ? `ON (${s.killReason})` : "off"}`);
      for (const [id, a] of Object.entries(s.agents)) {
        console.log(`${id}: ${a.paused ? `PAUSED (${a.reason})` : "active"}, ${a.violations.length} recent violations`);
      }
      const now = Date.now();
      const totals: Record<string, bigint> = {};
      for (const r of s.spend) {
        if (now - r.ts < 86_400_000) totals[`${r.agentId} ${r.asset}`] = (totals[`${r.agentId} ${r.asset}`] ?? 0n) + BigInt(r.amount);
      }
      for (const [k, v] of Object.entries(totals)) console.log(`24h spend, ${k}: ${v} base units`);
      const open = Object.values(s.reviews).filter((r) => r.status === "pending" && r.expires > now);
      console.log(open.length ? "Waiting for you:" : "Nothing is waiting for approval.");
      for (const r of open) console.log(`  ${r.id}  ${r.summary}  (expires in ${Math.ceil((r.expires - now) / 60_000)} min)`);
      return;
    }
    case "approve":
    case "reject":
      if (!args[0]) throw new Error(`Usage: ${command} <id>`);
      await security().resolveReview(args[0], command === "approve");
      console.log(`Review ${args[0]}: ${command === "approve" ? "approved" : "rejected"}`);
      await anchor(command, args[0]);
      return;
    case "kill":
      await security().kill(args.join(" ") || "stopped by owner");
      console.log("Kill switch ON. Every agent is blocked.");
      return;
    case "resume":
      await security().resume();
      console.log("Kill switch off. Paused agents stay paused.");
      await anchor("resume", "");
      return;
    case "pause":
      await security().pause(args[0], args.slice(1).join(" ") || "paused by owner");
      console.log(`${args[0]} paused`);
      await anchor("pause", args[0]);
      return;
    case "unpause":
      await security().unpause(args[0]);
      console.log(`${args[0]} active`);
      await anchor("unpause", args[0]);
      return;
    case "fund-compute": {
      const { fundCompute } = await import("../research/compute-inference");
      await fundCompute();
      return;
    }
    default:
      console.log(HELP);
      if (command && command !== "help") process.exitCode = 1;
  }
}

main().then(
  () => process.exit(process.exitCode ?? 0),
  (e) => {
    console.error(`Error: ${e.code === "EEXIST" ? "security state already exists; it was not changed" : explain(e)}`);
    process.exit(1);
  }
);
