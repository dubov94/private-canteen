// The provider-independent contract for model requests. Ingestion depends only on this;
// the CLI supplies an implementation (see `anthropic.ts`), and tests supply a mock.

import type { z } from 'zod';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface ModelRequest<T> {
  /** For progress reports and tests; not sent to the model. */
  readonly task: 'name' | 'translate' | 'repair' | 'verify';
  readonly model: string;
  readonly effort: Effort;
  readonly system: string;
  readonly prompt: string;
  /** The response must be JSON of this shape. */
  readonly schema: z.ZodType<T>;
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/**
 * Resolves with a response that matches the schema, or rejects. A rejection for a
 * response that was billed but cannot be used is a `ModelError` carrying its usage.
 */
export type CallModel = <T>(request: ModelRequest<T>) => Promise<{ value: T; usage: Usage }>;

export class ModelError extends Error {
  readonly usage: Usage;
  constructor(message: string, usage: Usage) {
    super(message);
    this.usage = usage;
  }
}

/** Adds `usage` to the running total for `model` in `totals`. */
function addUsage(totals: Record<string, Usage>, model: string, usage: Usage) {
  const total = totals[model] ?? { inputTokens: 0, outputTokens: 0 };
  totals[model] = {
    inputTokens: total.inputTokens + usage.inputTokens,
    outputTokens: total.outputTokens + usage.outputTokens,
  };
}

/**
 * Calls the model, adding the usage of every billed response to `totals`, including
 * responses that are rejected as unusable.
 */
export async function callCounted<T>(
  callModel: CallModel,
  request: ModelRequest<T>,
  totals: Record<string, Usage>,
): Promise<T> {
  try {
    const { value, usage } = await callModel(request);
    addUsage(totals, request.model, usage);
    return value;
  } catch (error) {
    if (error instanceof ModelError) addUsage(totals, request.model, error.usage);
    throw error;
  }
}

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
