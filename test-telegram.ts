// Checks that the Telegram bot token works. Run: npx ts-node --project frontend/agents/tsconfig.json test-telegram.ts
// It cannot test commands: a bot never receives its own messages, so send /start to it by hand.
import { loadEnv, requireEnv } from "./frontend/agents/shared/env";

async function main() {
  loadEnv();
  const res = await fetch(`https://api.telegram.org/bot${requireEnv("TELEGRAM_BOT_TOKEN")}/getMe`);
  const json: any = await res.json();
  if (!json.ok) throw new Error(json.description);
  console.log(`Bot token works: @${json.result.username}. Start it with "npm run bot", then send it /start.`);
}

main().catch((e) => {
  console.error("Failed:", e.message);
  process.exit(1);
});
