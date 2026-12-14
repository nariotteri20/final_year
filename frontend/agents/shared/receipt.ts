import type { Provider, TransactionReceipt } from "ethers";

/** Asks the chain for a receipt until it exists. Returns null when the time is up. */
export async function waitForReceipt(provider: Provider, hash: string, timeoutMs = 90_000): Promise<TransactionReceipt | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const receipt = await provider.getTransactionReceipt(hash).catch(() => null); // a failed request is just retried
    if (receipt || Date.now() > deadline) return receipt;
    await new Promise((r) => setTimeout(r, 2_000));
  }
}
