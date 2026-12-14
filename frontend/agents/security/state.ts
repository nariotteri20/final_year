// Security state shared by the web app, CLI and Telegram bot.
// One JSON file, guarded by an exclusive lock file. Missing, corrupt or locked state throws,
// and the Security Agent turns every throw into BLOCK.
import * as fs from "fs";
import * as path from "path";

export interface SpendRecord { id: string; agentId: string; asset: string; amount: string; ts: number }
export interface ReviewRecord {
  id: string;
  key: string;
  agentId: string;
  summary: string;
  status: "pending" | "approved" | "rejected" | "used";
  created: number;
  expires: number;
}
export interface AgentState { paused: boolean; reason: string; violations: number[]; calls: number[] }
export interface SecurityState {
  version: 1;
  killed: boolean;
  killReason: string;
  agents: Record<string, AgentState>;
  spend: SpendRecord[];
  reviews: Record<string, ReviewRecord>;
}

export interface StateStore {
  /** Runs fn with the state locked, then saves. If anything throws, nothing is saved. */
  update<T>(fn: (state: SecurityState) => T): Promise<T>;
  read(): SecurityState;
}

/** Repository root, the same for `npm run dev` (cwd=frontend) and `npm run bot` (cwd=root). */
export function projectRoot(): string {
  const cwd = process.cwd();
  return path.basename(cwd) === "frontend" ? path.dirname(/*turbopackIgnore: true*/ cwd) : cwd;
}

export function stateDir(): string {
  return process.env.AXIOM_STATE_DIR || path.join(/*turbopackIgnore: true*/ projectRoot(), ".axiom");
}

export function emptyState(): SecurityState {
  return { version: 1, killed: false, killReason: "", agents: {}, spend: [], reviews: {} };
}

const isObject = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
const isNumbers = (v: unknown) => Array.isArray(v) && v.every((n) => typeof n === "number" && Number.isFinite(n));

export function validateState(s: any): SecurityState {
  const ok =
    isObject(s) && s.version === 1 && typeof s.killed === "boolean" &&
    isObject(s.agents) &&
    Object.values(s.agents).every((a: any) => isObject(a) && typeof a.paused === "boolean" && isNumbers(a.violations) && isNumbers(a.calls)) &&
    Array.isArray(s.spend) &&
    s.spend.every((r: any) => isObject(r) && typeof r.agentId === "string" && typeof r.asset === "string" && /^\d+$/.test(r.amount) && Number.isFinite(r.ts)) &&
    isObject(s.reviews) &&
    Object.values(s.reviews).every((r: any) => isObject(r) && typeof r.key === "string" && typeof r.status === "string" && Number.isFinite(r.expires));
  if (!ok) throw new Error("security state is corrupt");
  return s as SecurityState;
}

const BUSY = new Set(["EEXIST", "EPERM", "EACCES", "EBUSY"]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class FileStateStore implements StateStore {
  readonly file: string;
  readonly lock: string;
  constructor(dir: string, private readonly lockTimeoutMs = 5_000) {
    this.file = path.join(dir, "security-state.json");
    this.lock = path.join(dir, "security-state.lock");
  }

  /** Creates the state file. Refuses to overwrite, so limits cannot be reset by accident. */
  init(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(emptyState(), null, 2), { flag: "wx" });
  }

  read(): SecurityState {
    for (let attempt = 0; ; attempt++) {
      try {
        return validateState(JSON.parse(fs.readFileSync(this.file, "utf-8")));
      } catch (e: any) {
        if (e.code === "ENOENT") throw new Error("security state not initialised (run: npm run security -- init)");
        if (BUSY.has(e.code) && attempt < 20) continue; // Windows: the file may be mid-rename
        throw new Error(e.code ? `security state unreadable: ${e.code}` : "security state is corrupt");
      }
    }
  }

  async update<T>(fn: (state: SecurityState) => T): Promise<T> {
    const deadline = Date.now() + this.lockTimeoutMs;
    let fd: number;
    for (;;) {
      try {
        fd = fs.openSync(this.lock, "wx");
        break;
      } catch (e: any) {
        if (!BUSY.has(e.code)) throw new Error(e.code === "ENOENT" ? "security state not initialised (run: npm run security -- init)" : `security state lock failed: ${e.code}`);
        if (Date.now() > deadline) throw new Error("security state is locked (if nothing is running: npm run security -- unlock)");
        await sleep(5 + Math.random() * 20);
      }
    }
    // Everything below is synchronous, so the lock is held only for a few milliseconds.
    try {
      const state = this.read();
      const result = fn(state);
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
      for (let attempt = 0; ; attempt++) {
        try {
          fs.renameSync(tmp, this.file);
          break;
        } catch (e: any) {
          if (!BUSY.has(e.code) || attempt >= 50) throw e;
        }
      }
      return result;
    } finally {
      fs.closeSync(fd);
      fs.rmSync(this.lock, { force: true, maxRetries: 5 });
    }
  }
}
