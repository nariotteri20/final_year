import type { NextConfig } from "next";
import path from "path";
import dotenv from "dotenv";

// Also read the .env in the project root (frontend/.env still wins), so every API route sees the same settings
dotenv.config({ path: path.resolve(process.cwd(), "../.env") });

const nextConfig: NextConfig = {
  reactStrictMode: false,
  serverExternalPackages: [
    "ethers",
    "dotenv",
    "grammy",
    "@0gfoundation/0g-storage-ts-sdk",
    "@0gfoundation/0g-compute-ts-sdk",
  ],
  experimental: {},
  env: {
    NEXT_PUBLIC_AGENT_REGISTRY_ADDRESS:   process.env.AGENT_REGISTRY_ADDRESS ?? '',
    NEXT_PUBLIC_REPUTATION_LEDGER_ADDRESS: process.env.REPUTATION_LEDGER_ADDRESS ?? '',
  },
};

export default nextConfig;
