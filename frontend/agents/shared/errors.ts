/** The useful part of an error. ethers hides the network's own message deep inside. */
export function explain(e: any): string {
  const network = e?.info?.error?.message ?? e?.error?.message;
  return String(network ?? e?.shortMessage ?? e?.message ?? e).slice(0, 400);
}
