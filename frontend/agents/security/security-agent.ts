// The Security Agent. Every agent action goes through authorize() and gets ALLOW, REVIEW or BLOCK.
// Decisions are made by fixed rules only. There is no AI in this file, on purpose.
import { randomBytes } from "crypto";
import { formatUnits } from "ethers";
import type { Action, AgentPolicy, Asset, Policy } from "./policy";
import type { AgentState, SecurityState, StateStore } from "./state";
import type { AuditEntry, AuditLog } from "./audit";

export interface Decision {
  id: string;
  decision: "ALLOW" | "REVIEW" | "BLOCK";
  code: string;
  reason: string;
}

export interface Context { sessionId?: string }

export interface SecurityDeps {
  policy: Policy;
  store: StateStore;
  audit: AuditLog;
  /** Writes a session's decisions to 0G. Must throw if they were not stored. */
  anchor: (sessionId: string, entries: AuditEntry[]) => Promise<string>;
  now?: () => number;
  envKilled?: () => boolean;
}

export class SecurityError extends Error {
  constructor(readonly result: Decision) {
    super(`SECURITY_${result.decision}: ${result.reason}`);
    this.name = "SecurityError";
  }
}

const DAY = 24 * 60 * 60_000;
const MINUTE = 60_000;
const DECIMALS: Record<Asset, number> = { ETH: 18, USDC: 6, OG: 18, OG_CREDIT: 18 };
const owns = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const same = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const has = (list: readonly string[] | undefined, v?: string) => !!v && !!list?.some((x) => same(x, v));
const show = (asset: Asset, v: bigint) => `${formatUnits(v, DECIMALS[asset])} ${asset === "OG_CREDIT" ? "0G credit" : asset}`;
const newId = (bytes = 6) => randomBytes(bytes).toString("hex");

type Outcome = Omit<Decision, "id"> & { violation?: boolean };
const allow = (): Outcome => ({ decision: "ALLOW", code: "OK", reason: "within policy" });
const block = (code: string, reason: string, violation = true): Outcome => ({ decision: "BLOCK", code, reason, violation });

export class SecurityAgent {
  private readonly unanchored = new Map<string, AuditEntry[]>();
  private readonly now: () => number;

  constructor(private readonly deps: SecurityDeps) {
    this.now = deps.now ?? Date.now;
  }

  get policy(): Policy {
    return this.deps.policy;
  }

  /** Decides on an action. ALLOW also reserves the spend, so parallel requests cannot share a budget. */
  authorize(agentId: string, action: Action, ctx: Context = {}): Promise<Decision> {
    return this.decide(agentId, action, ctx, (state, id) => this.evaluate(state, id, agentId, action, ctx, true));
  }

  /** Same checks, but reserves nothing. Used to ask for approval before any work is done. */
  preflight(agentId: string, action: Action, ctx: Context = {}): Promise<Decision> {
    return this.decide(agentId, action, ctx, (state, id) => this.evaluate(state, id, agentId, action, ctx, false));
  }

  /** Like authorize(), but throws unless the answer is ALLOW. */
  async require(agentId: string, action: Action, ctx: Context = {}): Promise<Decision> {
    const d = await this.authorize(agentId, action, ctx);
    if (d.decision !== "ALLOW") throw new SecurityError(d);
    return d;
  }

  /** Logs and throws a BLOCK found by the signer (bad price, failed audit write). */
  async refuse(agentId: string, action: Action, code: string, reason: string, ctx: Context = {}): Promise<never> {
    throw new SecurityError(await this.decide(agentId, action, ctx, () => block(code, reason, false)));
  }

  private async decide(agentId: string, action: Action, ctx: Context, judge: (s: SecurityState, id: string) => Outcome): Promise<Decision> {
    const id = newId();
    const toEntry = (o: Outcome): AuditEntry => ({
      id,
      ts: this.now(),
      agentId,
      decision: o.decision,
      code: o.code,
      reason: o.reason,
      action: describe(action),
      ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
    });
    let outcome: Outcome;
    let entry: AuditEntry;
    try {
      [outcome, entry] = await this.deps.store.update((state) => {
        const o = judge(state, id);
        if (o.violation) this.recordViolation(state, agentId, o);
        const e = toEntry(o);
        this.deps.audit.append(e); // throws => nothing is saved => BLOCK below
        return [o, e] as [Outcome, AuditEntry];
      });
    } catch (e: any) {
      // Fail closed: no state or no log means no action.
      outcome = block("SECURITY_FAILURE", `Security Agent unavailable: ${e?.message ?? e}`, false);
      entry = toEntry(outcome);
      try { this.deps.audit.append(entry); } catch { /* the log itself may be what failed */ }
    }
    if (ctx.sessionId) {
      const list = this.unanchored.get(ctx.sessionId) ?? [];
      list.push(entry);
      this.unanchored.set(ctx.sessionId, list);
    }
    return { id, decision: outcome.decision, code: outcome.code, reason: outcome.reason };
  }

  private evaluate(state: SecurityState, id: string, agentId: string, a: Action, ctx: Context, reserve: boolean): Outcome {
    const { policy } = this.deps;
    const now = this.now();
    if (this.deps.envKilled?.()) return block("KILLED", "kill switch is on (KILL_SWITCH in .env)", false);
    if (state.killed) return block("KILLED", `kill switch is on: ${state.killReason}`, false);
    if (!owns(policy.agents, agentId)) return block("UNKNOWN_AGENT", `unknown agent ${agentId}`, false);

    const agent = policy.agents[agentId];
    const st = agentState(state, agentId);
    if (st.paused) return block("PAUSED", `${agentId} is paused: ${st.reason}`, false);

    if (reserve) {
      st.calls = st.calls.filter((t) => now - t < MINUTE);
      if (st.calls.length >= agent.callsPerMinute) {
        return block("RATE_LIMIT", `${agentId} is over ${agent.callsPerMinute} calls per minute`, false);
      }
      st.calls.push(now);
    }

    if (!agent.actions.includes(a.kind)) {
      return block("ACTION_NOT_ALLOWED", `${agentId} may not ${a.kind}${a.detail ? ` (${a.detail})` : ""}`);
    }
    if (a.kind === "run" || a.kind === "sign_compute") return allow();

    // Everything from here is an on-chain transaction.
    const chain = a.chainId !== undefined && owns(policy.chains, String(a.chainId)) ? policy.chains[a.chainId] : undefined;
    if (!chain) return block("WRONG_CHAIN", `chain ${a.chainId ?? "missing"} is not allowed (testnets only)`);
    if (!has(policy.contracts[a.kind], a.contract)) return block("UNKNOWN_CONTRACT", `contract ${a.contract} is not allowed for ${a.kind}`);
    if (a.maxFee === undefined || a.maxFee > chain.maxFee) return block("FEE_TOO_HIGH", `network fee could exceed the ${chain.name} limit`);

    const badParty = checkParties(policy, agent, a);
    if (badParty) return badParty;
    if (a.kind === "ledger_write" || a.kind === "registry_write" || a.kind === "compute_ack") return allow();

    // Actions that move value
    const limit = a.asset ? agent.limits[a.asset] : undefined;
    if (!a.asset || a.amount === undefined || a.amount < 0n || !limit) return block("NO_LIMIT", `${agentId} has no limit set for this asset`);
    if (a.amount === 0n && a.kind !== "storage_write") return block("ZERO_AMOUNT", "amount is zero");
    if (a.amount > limit.perTx) {
      return block("OVER_TX_LIMIT", `${show(a.asset, a.amount)} is over the ${show(a.asset, limit.perTx)} per-transaction limit`);
    }
    state.spend = state.spend.filter((r) => now - r.ts < DAY);
    const spent = state.spend
      .filter((r) => r.agentId === agentId && r.asset === a.asset)
      .reduce((n, r) => n + BigInt(r.amount), 0n);
    if (spent + a.amount > limit.perDay) {
      return block("OVER_DAILY_LIMIT", `${show(a.asset, spent)} already used; ${show(a.asset, a.amount)} more is over the ${show(a.asset, limit.perDay)} daily limit`);
    }
    if (a.kind === "swap" && (a.minOut === undefined || a.minOut <= 0n)) return block("NO_MIN_OUTPUT", "swap has no minimum output");

    if (limit.reviewAbove !== undefined && a.amount > limit.reviewAbove) {
      const review = this.checkReview(state, agent, a, ctx, now, reserve);
      if (review) return review;
    }
    if (reserve) state.spend.push({ id, agentId, asset: a.asset, amount: a.amount.toString(), ts: now });
    return allow();
  }

  /** Returns null when the owner has approved exactly this action for this session. */
  private checkReview(state: SecurityState, agent: AgentPolicy, a: Action, ctx: Context, now: number, consume: boolean): Outcome | null {
    for (const [rid, r] of Object.entries(state.reviews)) if (now - r.expires > DAY) delete state.reviews[rid];
    const key = [ctx.sessionId ?? "", agent.id, a.kind, a.chainId, a.asset, a.amount, a.recipient, a.tokenOut].join("|").toLowerCase();
    const live = Object.values(state.reviews).find((r) => r.key === key && r.expires > now && r.status !== "used");
    if (live?.status === "approved") {
      if (consume) live.status = "used";
      return null;
    }
    if (live?.status === "rejected") return block("REVIEW_REJECTED", `you rejected review ${live.id}`, false);
    const rid = live?.id ?? newId(4);
    const summary = `${agent.id} ${a.kind} ${show(a.asset!, a.amount!)} to ${a.recipient}`;
    if (!live) {
      state.reviews[rid] = { id: rid, key, agentId: agent.id, summary, status: "pending", created: now, expires: now + this.deps.policy.reviewTtlMs };
    }
    return { decision: "REVIEW", code: `REVIEW:${rid}`, reason: `needs your approval: ${summary}` };
  }

  private recordViolation(state: SecurityState, agentId: string, o: Outcome) {
    const { policy } = this.deps;
    const st = agentState(state, agentId);
    const now = this.now();
    st.violations = st.violations.filter((t) => now - t < policy.violationWindowMs);
    st.violations.push(now);
    if (st.violations.length >= policy.pauseAfterViolations) {
      st.paused = true;
      st.reason = `${st.violations.length} violations, last: ${o.code}`;
      o.reason += `. ${agentId} is now paused`;
    }
  }

  /** Gives a reservation back. Only called when nothing was signed. */
  async release(decisionId: string): Promise<void> {
    await this.deps.store.update((s) => {
      s.spend = s.spend.filter((r) => r.id !== decisionId);
    });
  }

  /** Waits for the owner to approve or reject a review. Resolves to false on rejection or timeout. */
  async waitForReview(decision: Decision, pollMs = 2_000): Promise<boolean> {
    const rid = decision.code.replace("REVIEW:", "");
    for (;;) {
      const state = this.deps.store.read();
      const r = state.reviews[rid];
      if (state.killed || !r || r.status === "rejected" || r.expires <= this.now()) return false;
      if (r.status === "approved") return true;
      await new Promise((res) => setTimeout(res, pollMs));
    }
  }

  /** Stores the session's new decisions on 0G. Returns the 0G tx hash, or null if there was nothing new. */
  async anchorSession(sessionId: string): Promise<string | null> {
    const batch = (this.unanchored.get(sessionId) ?? []).slice();
    if (!batch.length) return null;
    const hash = await this.deps.anchor(sessionId, batch);
    const rest = (this.unanchored.get(sessionId) ?? []).slice(batch.length);
    if (rest.length) this.unanchored.set(sessionId, rest);
    else this.unanchored.delete(sessionId);
    return hash;
  }

  // ── Owner controls (used by the command line only) ────────────────────────
  private admin(code: string, reason: string, fn: (s: SecurityState) => void, agentId = "owner"): Promise<void> {
    return this.deps.store.update((s) => {
      fn(s);
      this.deps.audit.append({ id: newId(), ts: this.now(), agentId, decision: "ADMIN", code, reason, action: {} });
    });
  }

  kill(reason: string) {
    return this.admin("KILL", reason, (s) => { s.killed = true; s.killReason = reason; });
  }

  resume() {
    return this.admin("RESUME", "kill switch off", (s) => { s.killed = false; s.killReason = ""; });
  }

  async pause(agentId: string, reason: string) {
    this.assertAgent(agentId);
    await this.admin("PAUSE", reason, (s) => { const a = agentState(s, agentId); a.paused = true; a.reason = reason; }, agentId);
  }

  async unpause(agentId: string) {
    this.assertAgent(agentId);
    await this.admin("UNPAUSE", "unpaused by owner", (s) => { const a = agentState(s, agentId); a.paused = false; a.reason = ""; a.violations = []; }, agentId);
  }

  resolveReview(rid: string, approve: boolean) {
    return this.admin(approve ? "APPROVE" : "REJECT", `review ${rid}`, (s) => {
      const r = owns(s.reviews, rid) ? s.reviews[rid] : undefined;
      if (!r) throw new Error(`no review ${rid}`);
      if (r.status !== "pending") throw new Error(`review ${rid} is already ${r.status}`);
      if (r.expires <= this.now()) throw new Error(`review ${rid} has expired`);
      r.status = approve ? "approved" : "rejected";
      if (approve) r.expires = this.now() + this.deps.policy.reviewTtlMs; // time to finish and sign
    });
  }

  private assertAgent(agentId: string) {
    if (!owns(this.deps.policy.agents, agentId)) throw new Error(`unknown agent ${agentId}`);
  }
}

function agentState(s: SecurityState, id: string): AgentState {
  if (!owns(s.agents, id)) s.agents[id] = { paused: false, reason: "", violations: [], calls: [] };
  return s.agents[id];
}

function checkParties(policy: Policy, agent: AgentPolicy, a: Action): Outcome | null {
  if (a.kind === "swap") {
    if (!same(a.recipient, agent.wallet)) return block("UNKNOWN_RECIPIENT", `swap output must go to ${agent.id}'s own wallet, not ${a.recipient}`);
    if (!has(policy.tokensOut, a.tokenOut)) return block("UNKNOWN_TOKEN", `token ${a.tokenOut} is not allowed`);
  }
  if (a.kind === "pay" && !has(policy.payees, a.recipient)) return block("UNKNOWN_RECIPIENT", `${a.recipient} is not an approved payee`);
  if (a.kind === "approve" && !has(policy.spenders, a.spender)) return block("UNKNOWN_RECIPIENT", `${a.spender} is not an approved spender`);
  if ((a.kind === "compute_transfer" || a.kind === "compute_ack") && !has(policy.computeProviders, a.recipient)) {
    return block("UNKNOWN_RECIPIENT", `${a.recipient} is not an approved 0G Compute provider`);
  }
  return null;
}

function describe(a: Action): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(a)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, typeof v === "number" ? v : String(v).slice(0, 200)])
  );
}
