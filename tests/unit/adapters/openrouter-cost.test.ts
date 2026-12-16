import { expect, it } from "vitest";
import { createLlm } from "../../../src/adapters/llm";
const ask = async (usage: object) => {
  const f = (async () => new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "{}" } }], usage }))) as typeof fetch;
  return (await createLlm({ provider: "openai", apiKey: "k", model: "m", fetch: f, prices: { m: { input: 1, output: 2 } } })("s", "u", {}, (x) => x)).usd;
};
it("UI-03 counts what OpenRouter charged plus what the linked provider account was billed", async () => {
  expect(await ask({ cost: 0.002 })).toBeCloseTo(0.002); expect(await ask({ cost: 0, is_byok: true, cost_details: { upstream_inference_cost: 0.0032 } })).toBeCloseTo(0.0032);
  expect(await ask({ cost: 0.002, is_byok: false, cost_details: { upstream_inference_cost: 0.0019 } })).toBeCloseTo(0.002); expect(await ask({ prompt_tokens: 1e6, completion_tokens: 1e6 })).toBeCloseTo(3);
});
