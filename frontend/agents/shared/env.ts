import dotenv from "dotenv";
import path from "path";
import { projectRoot } from "../security/state";

let loaded = false;

/** Loads frontend/.env for scripts and the bot. Next.js has already loaded it for the web app. */
export function loadEnv(): void {
  if (loaded) return;
  loaded = true;
  const root = projectRoot();
  for (const file of ["frontend/.env.local", "frontend/.env", ".env"]) {
    dotenv.config({ path: path.join(/*turbopackIgnore: true*/ root, file) });
  }
}

export function requireEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`MISSING_VALUE: ${name} is not set`);
  return v;
}
