import type { TokenUsage, WorkerCost } from '../types.js';

interface ModelPricing {
  input_per_mtok: number;
  output_per_mtok: number;
  cache_creation_per_mtok: number;
  cache_read_per_mtok: number;
}

const PRICING: Record<string, ModelPricing> = {
  'claude-opus-4-6': {
    input_per_mtok: 15.0,
    output_per_mtok: 75.0,
    cache_creation_per_mtok: 18.75,
    cache_read_per_mtok: 1.5,
  },
  'claude-sonnet-4-6': {
    input_per_mtok: 3.0,
    output_per_mtok: 15.0,
    cache_creation_per_mtok: 3.75,
    cache_read_per_mtok: 0.3,
  },
  'claude-haiku-4-5-20251001': {
    input_per_mtok: 0.8,
    output_per_mtok: 4.0,
    cache_creation_per_mtok: 1.0,
    cache_read_per_mtok: 0.08,
  },
};

export function calculateCost(
  totalInput: number,
  totalOutput: number,
  totalCacheCreation: number,
  totalCacheRead: number,
  model: string,
): WorkerCost {
  const p = PRICING[model] ?? PRICING['claude-opus-4-6'];
  const inputCost = (totalInput / 1_000_000) * p.input_per_mtok;
  const outputCost = (totalOutput / 1_000_000) * p.output_per_mtok;
  const cacheCost =
    (totalCacheCreation / 1_000_000) * p.cache_creation_per_mtok +
    (totalCacheRead / 1_000_000) * p.cache_read_per_mtok;

  return {
    input_usd: round(inputCost),
    output_usd: round(outputCost),
    cache_usd: round(cacheCost),
    total_usd: round(inputCost + outputCost + cacheCost),
  };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
