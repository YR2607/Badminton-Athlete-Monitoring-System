/** Token cost accounting — per-model USD pricing (input/output per 1M tokens). */

const PRICING: Record<string, { in: number; out: number }> = {
  "gpt-4o-mini": { in: 0.15, out: 0.6 },
  "gpt-4o": { in: 2.5, out: 10 },
  "gpt-4.1-mini": { in: 0.4, out: 1.6 },
  "grok-4.20-non-reasoning": { in: 1.25, out: 2.5 },
  "grok-4.20-reasoning": { in: 1.25, out: 2.5 },
  "grok-4.20-0309-non-reasoning": { in: 1.25, out: 2.5 },
  "grok-4.20-0309-reasoning": { in: 1.25, out: 2.5 },
  "grok-4.7": { in: 2, out: 6 },
  "google/gemma-4-31b-it:free": { in: 0, out: 0 },
  "nvidia/nemotron-3-ultra-550b-a55b:free": { in: 0, out: 0 },
  "dots-studio/dots-3-note-preview:free": { in: 0, out: 0 },
  "baidu/ernie-5.5-flash-preview:free": { in: 0, out: 0 },
  "openrouter/free": { in: 0, out: 0 },
};

export function modelPricing(model: string) {
  return PRICING[model] ?? PRICING["gpt-4o-mini"];
}

export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = modelPricing(model);
  return Math.round(((inputTokens * p.in + outputTokens * p.out) / 1_000_000) * 1e6) / 1e6;
}
