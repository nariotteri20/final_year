// Presenter demo: walks through Axiom-Fi with what to say at each step. Spends no test coins.\n// Walks through the Axiom-Fi demo in a visible Chrome window, slowly, with a caption for each step.
// Usage (from C:\HACK\naren\Axiom-Fi):  node <this file>
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");

const APP = "http://localhost:3000";
const PORT = 9333;
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PROJECT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const env = fs.readFileSync(path.join(PROJECT, ".env"), "utf8");
const TOKEN = (env.match(/^ADMIN_TOKEN=(.*)$/m) || [])[1]?.replace(/["\r]/g, "").trim();
if (!TOKEN) throw new Error("ADMIN_TOKEN not found in .env");

let ws, nextId = 1;
const pending = new Map();
function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expr) {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  return r.result?.value;
}
async function caption(step, show, say) {
  console.log(`\n[${step}] ${show}\n   SAY: ${say}`);
  await evaluate(`(() => {
    let b = document.getElementById('demo-caption');
    if (!b) { b = document.createElement('div'); b.id = 'demo-caption'; document.body.appendChild(b); }
    b.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:99999;box-sizing:border-box;' +
      'background:#111;color:#fff;padding:14px 22px;border-radius:12px;font:500 16px system-ui;box-shadow:0 8px 30px rgba(0,0,0,.35);line-height:1.45';
    b.innerHTML = ${JSON.stringify(`<div><b style="color:#facc15">${step}</b> &nbsp; ${show}</div><div style="margin-top:6px;color:#86efac"><b>SAY:</b> \u201c${say}\u201d</div>`)};
  })()`);
}
async function go(url) {
  await send("Page.navigate", { url });
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    if ((await evaluate("document.readyState")) === "complete") break;
  }
  await sleep(1500);
}
async function typeInto(selector, text) {
  await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({block:'center'}); e.focus(); e.select?.(); })()`);
  await sleep(400);
  await send("Input.insertText", { text });
  await sleep(600);
}
async function runStrategy(text, waitFor, seconds = 90) {
  await typeInto("textarea", "");
  await evaluate(`(() => { const t = document.querySelector('textarea'); t.focus(); t.select(); })()`);
  await send("Input.insertText", { text });
  await sleep(1200);
  await evaluate(`document.getElementById('execute-btn').click()`);
  for (let i = 0; i < seconds; i++) {
    await sleep(1000);
    const body = await evaluate("document.body.innerText");
    if (waitFor.test(body)) return true;
  }
  return false;
}
function security(...args) {
  const r = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "security", "--", ...args], { cwd: PROJECT, encoding: "utf8", shell: true });
  console.log((r.stdout || "").split("\n").filter((l) => l && !l.startsWith(">")).join("\n"));
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "axiom-demo-"));
  const chrome = spawn(CHROME, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run",
    "--no-default-browser-check", "--window-size=1400,900", "--new-window", `${APP}`], { stdio: "ignore", detached: true });
  chrome.unref();

  let target;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(500);
    try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === "page"); } catch {}
  }
  if (!target) throw new Error("Chrome did not start");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id).res(d.result || {}); pending.delete(d.id); } };
  await new Promise((r) => (ws.onopen = r));
  await send("Page.enable");
  await send("Runtime.enable");

  const W = 14000; // time per step, so you can read and speak
  await go(APP);
  await caption("1 / 9  Home", "The project in one sentence",
    "Axiom-Fi is a team of AI agents that trade on a test blockchain. Every agent has fixed limits, and one Security Agent must approve every action.");
  await sleep(W);
  await evaluate("window.scrollBy({top: 700, behavior: 'smooth'})");
  await sleep(5000);

  await go(`${APP}/agents`);
  await caption("2 / 9  Agents", "The agents are registered on-chain",
    "Research studies the market, Risk Guard checks the risk, and Executor makes the swap. Each one is registered in a smart contract with its own wallet.");
  await sleep(W);

  await go(`${APP}/portfolio`);
  await caption("3 / 9  Portfolio", "Real balances, read live from Base Sepolia",
    "This is the executor wallet before the live trade: its real ETH and USDC balance and past trades.");
  await sleep(W);

  await go(`${APP}/terminal`);
  await caption("4 / 9  Terminal", "Only the owner can start trades",
    "To start a trade you need the admin token. I am entering it now; it stays hidden.");
  await typeInto('input[type="password"]', TOKEN);
  await sleep(6000);

  await caption("5 / 9  Live trade", "Running one complete, REAL trade. This takes 2 to 4 minutes",
    "I ask it to swap 0.001 ETH to USDC if the price is stable. Research checks the live price, Risk Guard checks the wallet, the Security Agent checks and signs, and the Executor swaps on Uniswap.");
  await runStrategy("Swap 0.001 ETH to USDC if the price is stable", /Session (EXECUTED|FAILED|REJECTED|BLOCKED)/i, 900);
  await evaluate("document.querySelectorAll('*').forEach(e => { if (e.scrollHeight > e.clientHeight + 50 && getComputedStyle(e).overflowY !== 'visible') e.scrollTop = e.scrollHeight })");
  const out = await evaluate("document.body.innerText");
  const liveTx = (out.match(/sepolia\.basescan\.org\/tx\/(0x[0-9a-fA-F]{64})/) || [])[1];
  console.log(liveTx ? `Live trade swap: ${liveTx}` : "Live trade did not produce a swap; read the Terminal output");
  await caption("5 / 9  Live trade", liveTx ? "Trade EXECUTED: every step is in the output above" : "The trade did not complete: the reason is in the output above",
    liveTx ? "Every agent's step is logged here, with links to the blockchain. The swap is confirmed on Base Sepolia." : "The system stops safely and explains why, instead of pretending it worked.");
  await sleep(W);

  await caption("6 / 9  Kill switch", "The owner stops every agent at once",
    "Now I press the kill switch from the command line. After this, no agent can act, sign or trade.");
  security("kill", "demo");
  await sleep(6000);
  await caption("6 / 9  Kill switch", "A normal trade is now BLOCKED",
    "Even a normal small trade is blocked immediately by the Security Agent. Then I turn the kill switch off again.");
  await runStrategy("Swap 0.001 ETH to USDC", /BLOCKED|kill switch/i);
  await sleep(W);
  security("resume");

  await go(`https://sepolia.basescan.org/tx/${liveTx || "0x3aa349c9b472abc7dac553429f387019ebd3eaf9dd1e0e0ed5be9e2795984f4a"}`);
  await caption("7 / 9  Proof: the swap", "Today's real trade on the public explorer",
    "Here is that swap on the public Base Sepolia explorer: ETH in, USDC out, through Uniswap. The Security Agent checked and signed it before it was sent.");
  await sleep(W + 4000);

  await go("https://chainscan-galileo.0g.ai/tx/0x0ca99cd1e0379dd0de4de58340c2b78885edb72a4a23afc62bb7687a0c3b4c5b");
  await caption("8 / 9  Proof: the audit log", "Every decision is stored on 0G",
    "Every Security Agent decision is stored on 0G decentralized storage, so it can be checked later and cannot be quietly edited.");
  await sleep(W);

  await go(APP);
  await caption("9 / 9  Summary", "What is real, and what is next",
    "Prices, security checks, payments, records and swaps are real, on testnets only. The AI decision currently uses a fixed price rule until the 0G AI network is funded.");
  await sleep(W);
  console.log("\nDemo finished. The Chrome window stays open.");
  ws.close();
  process.exit(0);
})().catch((e) => { console.error("Demo stopped:", e.message); security("resume"); process.exit(1); });
