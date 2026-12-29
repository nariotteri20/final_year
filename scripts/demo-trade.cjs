// Walks through the Axiom-Fi demo in a visible Chrome window, slowly, with a caption for each step.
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
async function caption(step, text) {
  console.log(`\n[${step}] ${text}`);
  await evaluate(`(() => {
    let b = document.getElementById('demo-caption');
    if (!b) { b = document.createElement('div'); b.id = 'demo-caption'; document.body.appendChild(b); }
    b.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;max-width:80%;' +
      'background:#111;color:#fff;padding:14px 22px;border-radius:12px;font:600 18px system-ui;box-shadow:0 8px 30px rgba(0,0,0,.35);text-align:center';
    b.innerHTML = ${JSON.stringify(`<span style="color:#facc15">${step}</span> &nbsp; ${text}`)};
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

  await go(APP);
  await caption("Step 1 of 6", "Axiom-Fi: AI agents trade on the Base Sepolia TEST network. One Security Agent approves every action");
  await sleep(6000);

  await go(`${APP}/agents`);
  await caption("Step 2 of 6", "The agents (Research, Risk Guard, Executor) are registered on-chain, each with its own wallet and limits");
  await sleep(7000);

  await go(`${APP}/portfolio`);
  await caption("Step 3 of 6", "BEFORE the trade: the executor wallet's real ETH and USDC balance");
  await sleep(7000);

  await go(`${APP}/terminal`);
  await caption("Step 4 of 6", "Terminal: enter the admin token (hidden) and a strategy, then press Execute");
  await typeInto('input[type="password"]', TOKEN);
  await sleep(1500);
  await caption("Step 5 of 6", "Running a REAL trade: Research -> Risk Guard -> Security Agent -> Executor swap on Uniswap. This takes a few minutes");
  const ok = await runStrategy("Swap 0.001 ETH to USDC if the price is stable", /Session (EXECUTED|FAILED|REJECTED|BLOCKED)|swap confirmed on Base Sepolia|Swap confirmed/i, 900);
  await evaluate("document.querySelectorAll('*').forEach(e => { if (e.scrollHeight > e.clientHeight + 50 && getComputedStyle(e).overflowY !== 'visible') e.scrollTop = e.scrollHeight })");
  await sleep(10000);
  const text = await evaluate("document.body.innerText");
  const tx = (text.match(/sepolia\.basescan\.org\/tx\/(0x[0-9a-fA-F]{64})/) || [])[1];
  console.log(ok ? "Trade finished" : "Trade did not finish in time", tx ? `swap tx ${tx}` : "no swap link found");

  if (tx) {
    await go(`https://sepolia.basescan.org/tx/${tx}`);
    await caption("Step 6 of 6", "PROOF: the swap on the public Base Sepolia explorer (BaseScan)");
    await sleep(12000);
    await go(`${APP}/portfolio`);
    await caption("Step 6 of 6", "AFTER the trade: the executor wallet now holds USDC. Demo finished");
    await sleep(8000);
  } else {
    await caption("Step 6 of 6", "The trade did not complete. Read the reason in the Terminal output");
  }
  console.log("\nDemo finished. The Chrome window stays open.");
  ws.close();
  process.exit(0);
})().catch((e) => { console.error("Demo stopped:", e.message); process.exit(1); });
