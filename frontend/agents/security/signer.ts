// The only signer agents ever receive. The key sits in a private field, and every signature
// goes through the Security Agent using the final transaction bytes.
import {
  AbstractSigner, Transaction, Wallet, getBytes, resolveProperties,
  type BlockTag, type Provider, type TransactionLike, type TransactionRequest, type TransactionResponse, type TypedDataDomain, type TypedDataField,
} from "ethers";
import { decodeTransaction } from "./decode";
import { type Context, type SecurityAgent } from "./security-agent";
import type { Action } from "./policy";

export interface GuardedSignerOptions {
  ctx?: Context;
  /** Gas settings forced onto every transaction (0G needs fixed values). */
  overrides?: TransactionRequest;
  /** Fresh on-chain quote for a swap, fetched by the guard itself and not supplied by the agent. */
  quote?: (action: Action) => Promise<bigint>;
  /** Told the hash as soon as a transaction is sent. */
  onSent?: (txHash: string) => void;
}

// Next free nonce per chain and wallet. An RPC can answer with an old count right after a confirmation.
const nextNonce = new Map<string, number>();

export class GuardedSigner extends AbstractSigner {
  readonly #wallet: Wallet;
  readonly #security: SecurityAgent;
  readonly #opts: GuardedSignerOptions;
  readonly agentId: string;

  constructor(agentId: string, wallet: Wallet, security: SecurityAgent, provider: Provider | null, opts: GuardedSignerOptions = {}) {
    super(provider);
    this.agentId = agentId;
    this.#wallet = wallet;
    this.#security = security;
    this.#opts = opts;
  }

  async getAddress(): Promise<string> {
    return this.#wallet.address;
  }

  connect(provider: Provider | null): GuardedSigner {
    return new GuardedSigner(this.agentId, this.#wallet, this.#security, provider, this.#opts);
  }

  override populateTransaction(tx: TransactionRequest): Promise<TransactionLike<string>> {
    const merged: any = { ...tx, ...this.#opts.overrides };
    if (merged.maxFeePerGas != null) delete merged.gasPrice; // never mix legacy and EIP-1559 fees
    return super.populateTransaction(merged);
  }

  override async getNonce(blockTag?: BlockTag): Promise<number> {
    const fromRpc = await super.getNonce(blockTag);
    const { chainId } = await this.provider!.getNetwork();
    return Math.max(fromRpc, nextNonce.get(`${chainId}:${this.#wallet.address}`) ?? 0);
  }

  /** Records a nonce that is known to be on the network, also when someone else broadcast it. */
  markUsed(chainId: bigint, nonce: number): void {
    const key = `${chainId}:${this.#wallet.address}`;
    nextNonce.set(key, Math.max(nextNonce.get(key) ?? 0, nonce + 1));
  }

  override async sendTransaction(tx: TransactionRequest): Promise<TransactionResponse> {
    const sent = await super.sendTransaction(tx);
    this.markUsed(sent.chainId, sent.nonce);
    this.#opts.onSent?.(sent.hash);
    return sent;
  }

  async signTransaction(tx: TransactionRequest | Transaction): Promise<string> {
    // Work on a private copy, so the transaction cannot change between the check and the signature.
    const final = await this.#finalise(tx);
    const action = decodeTransaction(final);
    const ctx = this.#opts.ctx;

    if (action.kind === "swap") await this.#checkPrice(action);
    const decision = await this.#security.require(this.agentId, action, ctx);

    if (action.kind === "swap") {
      try {
        // A trade is only signed once its approval is stored on 0G.
        if (!ctx?.sessionId) throw new Error("swap has no session");
        await this.#security.anchorSession(ctx.sessionId);
      } catch (e: any) {
        await this.#security.release(decision.id);
        return this.#security.refuse(this.agentId, action, "AUDIT_FAILURE", `approval could not be stored on 0G: ${e.message}`, ctx);
      }
      try {
        // That write takes time: honour a kill switch or pause that arrived meanwhile.
        await this.#security.require(this.agentId, { kind: "run", detail: "final check before signing" }, ctx);
      } catch (e) {
        await this.#security.release(decision.id);
        throw e;
      }
    }
    return this.#wallet.signTransaction(final);
  }

  async #finalise(tx: TransactionRequest | Transaction): Promise<Transaction> {
    if ((tx as Transaction).signature) throw new Error("SECURITY_BLOCK: transaction is already signed");
    if (typeof (tx as Transaction).unsignedSerialized === "string") {
      return Transaction.from((tx as Transaction).unsignedSerialized);
    }
    const { from, ...rest } = (await resolveProperties(tx as any)) as any;
    if (from && String(from).toLowerCase() !== this.#wallet.address.toLowerCase()) {
      throw new Error("SECURITY_BLOCK: transaction is from another wallet");
    }
    return Transaction.from(Transaction.from(rest).unsignedSerialized);
  }

  async #checkPrice(action: Action): Promise<void> {
    const refuse = (reason: string) => this.#security.refuse(this.agentId, action, "BAD_PRICE", reason, this.#opts.ctx);
    let quoted = 0n;
    try {
      if (!this.#opts.quote) throw new Error("no price source");
      quoted = await this.#opts.quote(action);
    } catch (e: any) {
      return refuse(`could not verify the swap price: ${e.message}`);
    }
    const floor = (quoted * BigInt(10_000 - this.#security.policy.maxSlippageBps)) / 10_000n;
    if (quoted <= 0n || (action.minOut ?? 0n) < floor) {
      return refuse(`minimum output ${action.minOut} is below the safe floor ${floor}`);
    }
  }

  /** Only 0G Compute request hashes (32 raw bytes), and only for agents allowed to sign them. */
  async signMessage(message: string | Uint8Array): Promise<string> {
    const isHash = typeof message !== "string" && getBytes(message).length === 32;
    await this.#security.require(this.agentId, isHash ? { kind: "sign_compute" } : { kind: "unknown", detail: "free-form message" }, this.#opts.ctx);
    return this.#wallet.signMessage(message);
  }

  /** Typed data covers Permit2 and gasless approvals. No agent needs it, so it is always refused. */
  async signTypedData(_domain: TypedDataDomain, _types: Record<string, TypedDataField[]>, _value: Record<string, any>): Promise<string> {
    await this.#security.require(this.agentId, { kind: "sign_typed", detail: "typed data / permit" }, this.#opts.ctx);
    throw new Error("SECURITY_BLOCK: typed data signing is disabled");
  }

  toJSON() {
    return { agentId: this.agentId, address: this.#wallet.address };
  }
}
