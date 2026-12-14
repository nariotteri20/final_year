// AI answers from the 0G Compute Network. Only providers on the fixed allowlist are used.
import { COMPUTE_PROVIDERS, getSigner, type Context } from "../security";
import { ogFees, ogProvider } from "../shared/zero-g-client";

// require, not import: the SDK's ES module build fails to load on Vercel
const { createZGComputeNetworkBroker } = require("@0gfoundation/0g-compute-ts-sdk") as typeof import("@0gfoundation/0g-compute-ts-sdk");

const openBroker = (ctx?: Context) => createZGComputeNetworkBroker(getSigner("research-001", ogProvider(), { ctx, overrides: ogFees() }) as any);

export interface Inference {
  response: string;
  providerAddress: string;
  model: string;
  /** True when the provider's TEE signature over this answer was checked and is valid. */
  verified: boolean;
}

export async function runDecentralizedInference(params: { prompt: string; ctx: Context }): Promise<Inference> {
  const broker = await openBroker(params.ctx);
  const problems: string[] = [];

  for (const provider of COMPUTE_PROVIDERS) {
    try {
      await broker.inference.getAccount(provider);
    } catch {
      problems.push(`${provider}: not funded`);
      continue;
    }
    try {
      const { endpoint, model } = await broker.inference.getServiceMetadata(provider);
      const headers = await broker.inference.getRequestHeaders(provider);
      const res = await fetch(`${endpoint.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", ...(headers as any) },
        body: JSON.stringify({ model, messages: [{ role: "user", content: params.prompt }] }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const result = await res.json();
      const content = result.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) throw new Error("empty answer");

      const chatId = res.headers.get("ZG-Res-Key") || result.id;
      const verified = await broker.inference
        .processResponse(provider, chatId, JSON.stringify(result.usage ?? {}))
        .catch((e: any) => { console.warn(`[0G Compute] could not verify the answer: ${e.message}`); return false; });
      return { response: content, providerAddress: provider, model, verified: verified === true };
    } catch (e: any) {
      problems.push(`${provider}: ${e.message}`);
    }
  }
  throw new Error(`0G_COMPUTE_ERROR: no provider answered (${problems.join("; ")}). If none is funded: npm run security -- fund-compute`);
}

/** One-time setup: deposit 3 test 0G, then give 1 each to the first two providers. */
export async function fundCompute(): Promise<void> {
  const broker = await openBroker();
  const hasLedger = await broker.ledger.getLedger().then(() => true, () => false);
  if (hasLedger) {
    console.log("0G Compute ledger already exists");
  } else {
    await broker.ledger.addLedger(3);
    console.log("Deposited 3 test 0G into the 0G Compute ledger");
  }
  for (const provider of COMPUTE_PROVIDERS.slice(0, 2)) {
    const funded = await broker.inference.getAccount(provider).then(() => true, () => false);
    if (!funded) await broker.ledger.transferFund(provider, "inference", 10n ** 18n);
    await broker.inference.acknowledgeProviderSigner(provider);
    console.log(`Provider ${provider} is ready`);
  }
}
