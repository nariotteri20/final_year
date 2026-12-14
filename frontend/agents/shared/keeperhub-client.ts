// KeeperHub broadcasts a transaction that is already checked and signed. It never sees a key,
// and it cannot change the transaction. Docs: https://docs.keeperhub.com/api
import { requireEnv } from "./env";

const KEEPERHUB_BASE = "https://app.keeperhub.com/api";
// Public RPC on purpose: workflows are stored at KeeperHub, so a private RPC key must not be in them.
const BROADCAST_RPC = "https://sepolia.base.org";

const headers = () => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${requireEnv("KEEPERHUB_API_KEY")}`,
});

async function call(method: string, path: string, body?: object): Promise<any> {
  const res = await fetch(`${KEEPERHUB_BASE}${path}`, {
    method,
    headers: headers(),
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const error: any = new Error(`KEEPERHUB_ERROR: ${path} returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
    error.status = res.status;
    throw error;
  }
  return res.json();
}

export async function registerBroadcast(name: string, signedTx: string): Promise<string> {
  const rpcBody = { jsonrpc: "2.0", method: "eth_sendRawTransaction", params: [signedTx], id: 1 };
  const data = await call("POST", "/workflows/create", {
    name,
    nodes: [
      {
        id: "trigger-1", type: "trigger", position: { x: 250, y: 5 },
        data: { type: "trigger", label: "Manual Trigger", config: { triggerType: "Manual" } },
      },
      {
        id: "action-1", type: "action", position: { x: 250, y: 150 },
        data: {
          type: "action", label: "Broadcast Transaction",
          config: {
            actionType: "HTTP Request", endpoint: BROADCAST_RPC, httpMethod: "POST",
            httpHeaders: JSON.stringify({ "Content-Type": "application/json" }), httpBody: JSON.stringify(rpcBody),
          },
        },
      },
    ],
    edges: [{ id: "e1-2", source: "trigger-1", target: "action-1", animated: true }],
  });
  if (!data?.id) throw new Error("KEEPERHUB_ERROR: no workflow id returned");
  return data.id;
}

export async function executeWorkflow(workflowId: string): Promise<string> {
  const data = await call("POST", `/workflow/${workflowId}/execute`);
  if (!data?.executionId) throw new Error("KEEPERHUB_ERROR: no execution id returned");
  return data.executionId;
}

/** Resolves when KeeperHub reports success. The caller must still check the on-chain receipt. */
export async function waitForExecution(executionId: string, timeoutMs = 120_000): Promise<object[]> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let result: any;
    try {
      result = await call("GET", `/workflows/executions/${executionId}/status`);
    } catch (e: any) {
      if (e.status === 401 || e.status === 403) throw e;
      console.warn(`[KeeperHub] ${e.message}`); // a new execution can take a moment to appear
    }
    if (result?.status === "success") return result.auditTrail ?? result.nodeStatuses ?? [];
    if (result?.status === "error" || result?.status === "failed") {
      throw new Error(`KEEPERHUB_ERROR: execution failed: ${result.error ?? result.message ?? "no reason given"}`);
    }
    await new Promise((r) => setTimeout(r, 4_000));
  }
  throw new Error("KEEPERHUB_ERROR: execution timed out");
}
