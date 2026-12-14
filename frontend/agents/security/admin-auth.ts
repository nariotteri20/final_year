// Protects every web route that can start a trade or sign with a project key.
import { createHash, timingSafeEqual } from "crypto";

const hash = (s: string) => createHash("sha256").update(s).digest();

/** Returns an error Response, or null when the request carries the right admin token. */
export function requireAdmin(req: Request): Response | null {
  const expected = process.env.ADMIN_TOKEN ?? "";
  if (expected.length < 24) {
    return Response.json({ error: "ADMIN_TOKEN is not set (24+ characters) in frontend/.env, so trading is locked" }, { status: 503 });
  }
  const given = req.headers.get("x-admin-token") ?? "";
  if (!timingSafeEqual(hash(given), hash(expected))) {
    return Response.json({ error: "Wrong or missing admin token" }, { status: 401 });
  }
  return null;
}
