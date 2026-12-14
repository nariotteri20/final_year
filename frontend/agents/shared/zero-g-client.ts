// 0G storage client. Every write is a real transaction on 0G Galileo, signed through the
// Security Agent, and counts as done only after its receipt confirms it. Anything else throws.
import { Batcher, Indexer, getFlowContract } from "@0gfoundation/0g-storage-ts-sdk";
import { FetchRequest, JsonRpcProvider, Network, id, parseUnits } from "ethers";
import * as fs from "fs";
import * as path from "path";
import { OG_GALILEO, getSigner } from "../security";
import { stateDir } from "../security/state";
import { loadEnv, requireEnv } from "./env";
import { waitForReceipt } from "./receipt";

const SUBMIT_TIMEOUT_MS = 90_000;
const UPLOAD_TIMEOUT_MS = 120_000;

/** Galileo refuses tips under 100 gwei, and its own suggestion (2000 gwei) costs far more than needed. */
export function ogFees() {
  loadEnv();
  const tip = parseUnits(process.env.OG_TIP_GWEI || "120", "gwei");
  return { type: 2, maxPriorityFeePerGas: tip, maxFeePerGas: tip + parseUnits("1", "gwei") };
}
const STORAGE_GAS = 700_000n; // real submissions use about 400,000; the rest is not charged

let provider: JsonRpcProvider | null = null;

export function ogProvider(): JsonRpcProvider {
  if (!provider) {
    loadEnv();
    const req = new FetchRequest(requireEnv("OG_EVM_RPC"));
    req.timeout = 90_000; // Galileo can be slow
    provider = new JsonRpcProvider(req, Network.from(OG_GALILEO), { staticNetwork: true });
  }
  return provider;
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

// One write at a time: they share a wallet, so parallel writes would clash on the nonce.
let queue: Promise<unknown> = Promise.resolve();

function store(key: string, value: object, label: string, waitForUpload = false): Promise<{ txHash: string; nodeUrl: string }> {
  const job = queue.then(() => submit(key, value, label, waitForUpload));
  queue = job.catch(() => {});
  return job;
}

async function submit(key: string, value: object, label: string, waitForUpload: boolean) {
  loadEnv();
  const rpc = requireEnv("OG_EVM_RPC");
  const [nodes, err] = await (new Indexer(requireEnv("OG_INDEXER_URL")) as any).selectNodes(1);
  if (err || !nodes?.length) throw new Error(`0G_NETWORK_ERROR: no storage node available: ${err}`);

  let onSent!: (hash: string) => void;
  const sent = new Promise<string>((resolve) => { onSent = resolve; });
  const signer = getSigner("storage-001", ogProvider(), { overrides: { ...ogFees(), gasLimit: STORAGE_GAS }, onSent });
  const flow = getFlowContract(requireEnv("OG_FLOW_CONTRACT"), signer as any);
  const batcher: any = new Batcher(1, nodes, flow as any, rpc);
  batcher.streamDataBuilder.set(
    id(process.env.OG_STREAM_ID || "axiom-default-stream"),
    Uint8Array.from(Buffer.from(key, "utf-8")),
    Uint8Array.from(Buffer.from(JSON.stringify(value), "utf-8"))
  );

  const upload: Promise<string> = batcher.exec().then(([res, e]: [any, Error | null]) => {
    if (e) throw e;
    return res?.txHash ?? "";
  });
  const txHash = await withTimeout(Promise.race([sent, upload]), SUBMIT_TIMEOUT_MS, `0G_ERROR: ${label} was not submitted in time`);
  if (!txHash) throw new Error(`0G_ERROR: ${label} returned no transaction`);
  upload.catch((e) => console.error(`[0G] ${label} ${txHash}: data upload failed: ${e.message}`));

  const receipt = await waitForReceipt(ogProvider(), txHash, SUBMIT_TIMEOUT_MS);
  if (receipt?.status !== 1) throw new Error(`0G_ERROR: ${label} transaction ${txHash} was not confirmed`);
  if (waitForUpload) await withTimeout(upload, UPLOAD_TIMEOUT_MS, `0G_ERROR: ${label} data was not stored in time`);

  return { txHash, nodeUrl: String(nodes[0]?.url ?? nodes[0]) };
}

// ─── Local replica ───────────────────────────────────────────────────────────
// Galileo has no public KV read nodes, so reads come from this local copy.
// It is written only after the matching 0G transaction is confirmed.
const replicaFile = () => path.join(stateDir(), "kv-replica.json");

function loadReplica(): Record<string, any> {
  const file = replicaFile();
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    throw new Error(`0G_REPLICA_CORRUPT: ${file} cannot be read. Fix or delete it.`);
  }
}

function saveReplica(key: string, value: object) {
  const file = replicaFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const data = { ...loadReplica(), [key]: value };
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export async function write0GKV(params: { key: string; value: object }): Promise<{ txHash: string; nodeUrl: string }> {
  const result = await store(params.key, params.value, `KV write "${params.key}"`);
  saveReplica(params.key, { ...params.value, _og_txHash: result.txHash, _og_ts: Date.now() });
  return result;
}

export async function read0GKV(key: string): Promise<any | null> {
  const data = loadReplica();
  return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
}

export async function write0GLog(params: {
  agentId: string;
  event: string;
  data: object;
  /** Also wait until the storage node has the data, not only the on-chain record of it. */
  waitForUpload?: boolean;
}): Promise<{ txHash: string }> {
  const ts = Date.now();
  const entry = { agentId: params.agentId, event: params.event, data: params.data, timestamp: ts };
  return store(`log:${params.agentId}:${ts}`, entry, `${params.event} log`, params.waitForUpload);
}
