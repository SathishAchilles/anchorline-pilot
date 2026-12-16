import { messageOf, type Fetch } from "./http";

export type Provider = "anthropic" | "openai";
/** US dollars per million tokens. */
export interface Price { input: number; output: number }

/** List prices, checked 2026-11. Pass `prices` to add a model or correct one. */
export const PRICES: Record<string, Price> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-haiku-4-5": { input: 1, output: 5 },
};
/** Used for a model with no listed price: deliberately high, so cost is never reported as zero. */
export const UNLISTED_PRICE: Price = { input: 10, output: 50 };

export interface LlmOptions {
  provider: Provider; apiKey: string; model: string; baseUrl?: string;
  prices?: Record<string, Price>; timeoutMs?: number; maxTokens?: number; retryDelayMs?: number; fetch?: Fetch;
}

/** `usd` is what the failed attempts still cost. */
export class AnalystError extends Error {
  constructor(message: string, readonly usd: number) { super(message); }
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const count = (v: unknown): number => (typeof v === "number" && v >= 0 ? v : 0);

export function createLlm(o: LlmOptions) {
  if (!o.apiKey || !o.model) throw new Error("The AI key and model are required");
  const http = o.fetch ?? fetch;
  const price = o.prices?.[o.model] ?? PRICES[o.model] ?? UNLISTED_PRICE;
  const base = (o.baseUrl ?? (o.provider === "anthropic" ? "https://api.anthropic.com" : "https://api.openai.com/v1")).replace(/\/+$/, "");

  function request(system: string, user: string, schema: Json): { url: string; headers: Record<string, string>; body: Json } {
    if (o.provider === "anthropic") {
      return {
        url: `${base.replace(/\/v1$/, "")}/v1/messages`,
        headers: { "x-api-key": o.apiKey, "anthropic-version": "2026-10-21" },
        body: {
          model: o.model, max_tokens: o.maxTokens ?? 16_000, system, messages: [{ role: "user", content: user }],
          output_config: { format: { type: "json_schema", schema } },
        },
      };
    }
    return {
      url: `${base}/chat/completions`, headers: { authorization: `Bearer ${o.apiKey}` },
      body: {
        model: o.model, response_format: { type: "json_object" },
        messages: [{ role: "system", content: `${system}\n\nAnswer with one JSON object that fits this JSON Schema:\n${JSON.stringify(schema)}` }, { role: "user", content: user }],
      },
    };
  }

  function unpack(raw: Json): { text: string; usd: number; stopped: string } {
    const usage = obj(raw.usage);
    if (o.provider === "anthropic") {
      const blocks = Array.isArray(raw.content) ? raw.content.map(obj) : [];
      const input = count(usage.input_tokens) + 1.25 * count(usage.cache_creation_input_tokens) + 0.1 * count(usage.cache_read_input_tokens);
      return {
        text: blocks.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join(""),
        usd: (input * price.input + count(usage.output_tokens) * price.output) / 1e6, stopped: String(raw.stop_reason ?? ""),
      };
    }
    const choice = obj(Array.isArray(raw.choices) ? raw.choices[0] : null);
    const content = obj(choice.message).content;
    return {
      text: typeof content === "string" ? content : "",
      // OpenRouter reports what it actually charged, and separately what your own provider key was billed; otherwise estimate from the price list.
      usd: typeof usage.cost === "number" ? usage.cost + (usage.is_byok === true ? count(obj(usage.cost_details).upstream_inference_cost) : 0) : (count(usage.prompt_tokens) * price.input + count(usage.completion_tokens) * price.output) / 1e6, stopped: String(choice.finish_reason ?? ""),
    };
  }

  /** Asks for JSON and checks it with `accept`, which throws when the answer is unusable. Tries twice, then throws. */
  return async function ask<T>(system: string, user: string, schema: Json, accept: (json: unknown) => T): Promise<{ value: T; usd: number }> {
    let usd = 0;
    let last = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, o.retryDelayMs ?? 1000));
      try {
        const { url, headers, body } = request(system, user, schema);
        const res = await http(url, {
          method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(o.timeoutMs ?? 60_000),
        });
        const text = await res.text();
        if (!res.ok) {
          last = `HTTP ${res.status}`;
          if (res.status < 500 && res.status !== 429 && res.status !== 408) break;
          continue;
        }
        const reply = unpack(obj(JSON.parse(text)));
        usd += reply.usd;
        if (!["end_turn", "stop", "stop_sequence", ""].includes(reply.stopped)) throw new Error(`the answer stopped early (${reply.stopped})`);
        const json: unknown = JSON.parse(reply.text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
        return { value: accept(json), usd };
      } catch (e) {
        last = e instanceof SyntaxError ? "the answer was not valid JSON" : messageOf(e).slice(0, 300);
      }
    }
    throw new AnalystError(`The AI request failed: ${last}`, usd);
  };
}
