import "server-only";
import { createAlpaca } from "../adapters/alpaca";
import { createAnalyst } from "../adapters/analyst";
import { createGmail } from "../adapters/gmail";
import { createNews } from "../adapters/news";
import { loadConfig } from "./config";
import { PostgresStore } from "./store";
import type { Deps } from "./tick";

const need = (name: string, ...also: string[]) => { for (const n of [name, ...also]) if (process.env[n]) return process.env[n]!; throw new Error(`Missing setting: ${name}`); };
let store: PostgresStore | undefined;
export const getStore = () => (store ??= new PostgresStore(need("DATABASE_URL")));

export function createDeps(): Deps {
  const config = loadConfig(process.env);
  const key = need("ALPACA_KEY"), secret = need("ALPACA_SECRET", "ALPACE_SECRET");
  const claude = process.env.ANTHROPIC_API_KEY;
  return {
    config, store: getStore(), clock: { now: () => new Date() },
    broker: createAlpaca({ tradingUrl: "https://paper-api.alpaca.markets", dataUrl: "https://data.alpaca.markets", key, secret }),
    news: createNews({ alpaca: { key, secret }, userAgent: need("SEC_USER_AGENT"), secContact: process.env.SEC_CONTACT }),
    analyst: claude ? createAnalyst({ provider: "anthropic", apiKey: claude, model: process.env.AI_MODEL ?? "claude-haiku-5-5" })
      : createAnalyst({ provider: "openai", apiKey: need("AI_API_KEY"), model: need("AI_MODEL"), baseUrl: need("AI_BASE_URL") }),
    mailbox: createGmail({ clientId: need("GOOGLE_CLIENT_ID"), clientSecret: need("GOOGLE_CLIENT_SECRET"), refreshToken: need("GMAIL_REFRESH_TOKEN"), address: config.systemEmail, trustedEmail: config.trustedEmail }),
  };
}
