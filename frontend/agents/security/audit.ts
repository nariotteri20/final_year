// Every decision goes to a local hash-chained log first. If that write fails, the action is blocked.
// Session decisions are then written to 0G storage in batches (see security-agent.ts).
import * as fs from "fs";
import * as path from "path";
import { createHash } from "crypto";

export interface AuditEntry {
  id: string;
  ts: number;
  agentId: string;
  decision: "ALLOW" | "REVIEW" | "BLOCK" | "ADMIN";
  code: string;
  reason: string;
  action: Record<string, string | number>;
  sessionId?: string;
}

export interface AuditLog {
  append(entry: AuditEntry): void;
}

const GENESIS = "0".repeat(64);
const digest = (prev: string, body: string) => createHash("sha256").update(prev + body).digest("hex");

export class FileAuditLog implements AuditLog {
  readonly file: string;
  constructor(dir: string) {
    this.file = path.join(dir, "security-audit.jsonl");
  }

  private lastHash(): string {
    if (!fs.existsSync(this.file)) return GENESIS;
    const fd = fs.openSync(this.file, "r");
    try {
      const size = fs.fstatSync(fd).size;
      if (size === 0) return GENESIS;
      const buf = Buffer.alloc(Math.min(size, 16_384));
      fs.readSync(fd, buf, 0, buf.length, size - buf.length);
      return JSON.parse(buf.toString("utf-8").trimEnd().split("\n").pop()!).hash;
    } finally {
      fs.closeSync(fd);
    }
  }

  append(entry: AuditEntry): void {
    const prev = this.lastHash();
    const hash = digest(prev, JSON.stringify(entry));
    fs.appendFileSync(this.file, JSON.stringify({ entry, prev, hash }) + "\n");
  }

  /** Returns the number of entries, or throws at the first edited or missing line. */
  verify(): number {
    if (!fs.existsSync(this.file)) return 0;
    let prev = GENESIS;
    const lines = fs.readFileSync(this.file, "utf-8").trimEnd().split("\n").filter(Boolean);
    lines.forEach((line, i) => {
      const r = JSON.parse(line);
      if (r.prev !== prev || r.hash !== digest(prev, JSON.stringify(r.entry))) throw new Error(`audit log broken at line ${i + 1}`);
      prev = r.hash;
    });
    return lines.length;
  }
}
