// Encodes 0G calls with the SDKs' own ABIs, to prove the guard recognises what the SDKs really send.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as path from "path";
import { Interface, Transaction, ZeroHash } from "ethers";
import { decodeTransaction } from "../decode";
import { COMPUTE_PROVIDERS, CONTRACTS, OG_GALILEO } from "../policy";

const sdk = (pkg: string, file: string) => require(path.resolve(__dirname, "../../../../node_modules/@0gfoundation", pkg, "lib.commonjs", file));
const { LedgerManager__factory } = sdk("0g-compute-ts-sdk", "ledger/contract/typechain/factories/LedgerManager__factory.js");
const { InferenceServing__factory } = sdk("0g-compute-ts-sdk", "inference/contract/typechain/factories/InferenceServing__factory.js");
const { getFlowContract } = require("@0gfoundation/0g-storage-ts-sdk");

const ledger = new Interface(LedgerManager__factory.abi);
const inference = new Interface(InferenceServing__factory.abi);
const decode = (to: string, data: string, value = 0n) =>
  decodeTransaction(Transaction.from({ type: 2, chainId: OG_GALILEO, to, data, value, nonce: 0, gasLimit: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }));
const provider = COMPUTE_PROVIDERS[0];

test("0G Compute calls are recognised", () => {
  assert.equal(decode(CONTRACTS.OG_LEDGER, ledger.encodeFunctionData("addLedger", [""]), 3n).kind, "compute_deposit");
  assert.equal(decode(CONTRACTS.OG_LEDGER, ledger.encodeFunctionData("depositFund", []), 1n).kind, "compute_deposit");
  const t = decode(CONTRACTS.OG_LEDGER, ledger.encodeFunctionData("transferFund", [provider, "inference-v1", 5n]));
  assert.deepEqual([t.kind, t.recipient, t.amount, t.asset], ["compute_transfer", provider, 5n, "OG_CREDIT"]);
  const a = decode(CONTRACTS.OG_INFERENCE, inference.encodeFunctionData("acknowledgeTEESigner", [provider, true]));
  assert.deepEqual([a.kind, a.recipient], ["compute_ack", provider]);
  assert.equal(decode(CONTRACTS.OG_LEDGER, ledger.encodeFunctionData("refund", [1n])).kind, "unknown");
});

test("0G storage submissions are recognised", () => {
  const flow = getFlowContract(CONTRACTS.OG_FLOW, null as any).interface;
  const data = flow.encodeFunctionData("submit", [{ data: { length: 1n, tags: "0x", nodes: [{ root: ZeroHash, height: 0n }] }, submitter: provider }]);
  assert.equal(decode(CONTRACTS.OG_FLOW, data, 7n).kind, "storage_write");
});
