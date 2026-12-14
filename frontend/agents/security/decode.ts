// Works out what a transaction REALLY does from its final bytes.
// Agents never describe their own transactions; anything not recognised is "unknown" and blocked.
import { Interface, getAddress, type Transaction } from "ethers";
import { Action, BASE_SEPOLIA, CONTRACTS, OG_GALILEO } from "./policy";

export const ROUTER_ABI = [
  "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)",
];
const ROUTER = new Interface(ROUTER_ABI);
const ERC20 = new Interface([
  "function transfer(address to,uint256 amount) returns (bool)",
  "function approve(address spender,uint256 amount) returns (bool)",
]);
const LEDGER = new Interface([
  "function recordDecision(bytes32,bytes32,uint8,int8)",
  "function recordOutcome(bytes32,int8,int256)",
]);
const REGISTRY = new Interface(["function registerAgent(bytes32,address,string,string,string[])"]);
const FLOW = new Interface([
  "function submit(((uint256 length,bytes tags,(bytes32 root,uint256 height)[] nodes) data,address submitter) submission) payable",
]);
const COMPUTE = new Interface([
  "function addLedger(string) payable",
  "function depositFund() payable",
  "function transferFund(address,string,uint256)",
]);
const INFERENCE = new Interface(["function acknowledgeTEESigner(address,bool)"]);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// Strict: the calldata must be exactly the canonical encoding, with no extra bytes.
function parse(iface: Interface, data: string) {
  try {
    const call = iface.parseTransaction({ data });
    if (!call) return null;
    return iface.encodeFunctionData(call.fragment, call.args) === data.toLowerCase() ? call : null;
  } catch {
    return null;
  }
}

export function decodeTransaction(tx: Transaction): Action {
  const chainId = Number(tx.chainId);
  const gasPrice = tx.maxFeePerGas ?? tx.gasPrice ?? 0n;
  const base = { chainId, maxFee: tx.gasLimit * gasPrice };
  const unknown = (detail: string): Action => ({ ...base, kind: "unknown", contract: tx.to ?? undefined, detail });

  if (tx.type !== 0 && tx.type !== 1 && tx.type !== 2) return unknown(`transaction type ${tx.type}`);
  if (!tx.to) return unknown("contract creation");
  const to = getAddress(tx.to);
  if (tx.data === "0x") {
    return { ...base, kind: "native_transfer", contract: to, recipient: to, amount: tx.value };
  }

  if (chainId === OG_GALILEO) {
    if (parse(FLOW, tx.data)) return { ...base, kind: "storage_write", contract: to, asset: "OG", amount: tx.value };
    const c = parse(COMPUTE, tx.data);
    if (c?.name === "transferFund") {
      if (tx.value !== 0n) return unknown("transferFund with value");
      return { ...base, kind: "compute_transfer", contract: to, asset: "OG_CREDIT", amount: c.args[2], recipient: getAddress(c.args[0]) };
    }
    if (c) return { ...base, kind: "compute_deposit", contract: to, asset: "OG", amount: tx.value };
    const ack = parse(INFERENCE, tx.data);
    if (ack && tx.value === 0n) return { ...base, kind: "compute_ack", contract: to, recipient: getAddress(ack.args[0]) };
    return unknown("unrecognised 0G call");
  }

  const swap = parse(ROUTER, tx.data);
  if (swap) {
    const p = swap.args[0];
    if (!same(p.tokenIn, CONTRACTS.WETH)) return unknown("swap input is not ETH");
    if (tx.value !== p.amountIn) return unknown("swap value does not match amountIn");
    return {
      ...base,
      kind: "swap",
      contract: to,
      asset: "ETH",
      amount: p.amountIn,
      recipient: getAddress(p.recipient),
      tokenOut: getAddress(p.tokenOut),
      poolFee: Number(p.fee),
      minOut: p.amountOutMinimum,
    };
  }

  if (tx.value !== 0n) return unknown("unexpected ETH value");

  const erc20 = parse(ERC20, tx.data);
  if (erc20) {
    const asset = same(to, CONTRACTS.USDC) ? "USDC" : same(to, CONTRACTS.WETH) ? "ETH" : undefined;
    const party = getAddress(erc20.args[0]);
    return erc20.name === "approve"
      ? { ...base, kind: "approve", contract: to, asset, amount: erc20.args[1], spender: party }
      : { ...base, kind: "pay", contract: to, asset, amount: erc20.args[1], recipient: party };
  }
  if (parse(LEDGER, tx.data)) return { ...base, kind: "ledger_write", contract: to };
  if (parse(REGISTRY, tx.data)) return { ...base, kind: "registry_write", contract: to };
  return unknown(chainId === BASE_SEPOLIA ? "unrecognised call" : `unsupported chain ${chainId}`);
}
