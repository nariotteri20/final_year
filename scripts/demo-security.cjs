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
  await caption("Step 1 of 7", "Home page: AI agents trade on a TEST network, and one Security Agent controls them all");
  await sleep(6000);
  await evaluate("window.scrollBy({top: 700, behavior: 'smooth'})");
  await sleep(4000);

  await go(`${APP}/agents`);
  await caption("Step 2 of 7", "Agents page: every agent is registered in a smart contract on Base Sepolia, with its own wallet");
  await sleep(8000);

  await go(`${APP}/portfolio`);
  await caption("Step 3 of 7", "Portfolio page: the executor wallet's real balance, read live from the blockchain");
  await sleep(8000);

  await go(`${APP}/terminal`);
  await caption("Step 4 of 7", "Terminal: paste the admin token (hidden), so only the owner can start trades");
  await typeInto('input[type="password"]', TOKEN);
  await sleep(3000);

  await caption("Step 5 of 7", "Try an unsupported trade: 'Buy ETH with USDC'. The rules reject it");
  await runStrategy("Buy ETH with USDC please", /REJECTED|not supported|refuses buying/i);
  await sleep(7000);

  await caption("Step 6 of 7", "The owner presses the KILL SWITCH from the command line (npm run security -- kill)");
  security("kill", "demo");
  await sleep(4000);
  await caption("Step 6 of 7", "Now try a normal trade: 'Swap 0.001 ETH to USDC'. The Security Agent BLOCKS it");
  await runStrategy("Swap 0.001 ETH to USDC", /BLOCKED|kill switch/i);
  await sleep(8000);

  await caption("Step 7 of 7", "Turn the kill switch off again (npm run security -- resume). Demo finished. You can close this window");
  security("resume");
  console.log("\nDemo finished. The Chrome window stays open.");
  ws.close();
  process.exit(0);
})().catch((e) => { console.error("Demo stopped:", e.message); security("resume"); process.exit(1); });
