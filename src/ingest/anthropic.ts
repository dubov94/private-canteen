// The model contract implemented with the Claude API. A refusal, a truncated answer or
// an answer that does not match the schema is an error; there is no fallback model.

import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { type CallModel, ModelError, type Usage } from './model.ts';

/** US dollars per million input and output tokens, for cost estimates only. */
const PRICES: Readonly<Record<string, readonly [number, number]>> = {
  'claude-opus-5-5': [4, 20],
  'claude-fable-5-2': [8, 40],
  'claude-sonnet-5-5': [2, 10],
};

/** The estimated cost of `usage` on `model`, if its price is known. */
export function estimatedUsd(model: string, usage: Usage): number | undefined {
  const price = PRICES[model];
  return price && (usage.inputTokens * price[0] + usage.outputTokens * price[1]) / 1e6;
}

/** Calls the Messages API with `client`, which the caller constructs and configures. */
export function anthropicModel(client: Anthropic): CallModel {
  return async ({ model, effort, system, prompt, schema }) => {
    // `create` rather than `parse`, which throws on invalid output and loses the usage.
    const response = await client.messages
      .create({
        model,
        max_tokens: 16_000,
        system,
        messages: [{ role: 'user', content: prompt }],
        output_config: { effort, format: zodOutputFormat(schema) },
      })
      .catch((error: unknown) => {
        if (!(error instanceof Anthropic.APIError)) throw error;
        // Nothing was billed; keep the request ID for diagnosis.
        const id = error.requestID ? ` (request ${error.requestID})` : '';
        throw new ModelError(`${model}: ${error.message}${id}`, {
          inputTokens: 0,
          outputTokens: 0,
        });
      });
    const usage = {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
    const fail = (problem: string) =>
      new ModelError(`${model} ${problem} (request ${response._request_id ?? 'unknown'})`, usage);
    if (response.stop_reason === 'refusal') {
      throw fail(`declined the request (${response.stop_details?.category ?? 'no category'})`);
    }
    if (response.stop_reason !== 'end_turn') throw fail(`stopped early: ${response.stop_reason}`);
    const text = response.content.flatMap((block) => (block.type === 'text' ? [block.text] : []));
    let json: unknown;
    try {
      json = JSON.parse(text.join(''));
    } catch {
      throw fail('returned text that is not JSON');
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw fail(`returned JSON of the wrong shape: ${parsed.error.message}`);
    return { value: parsed.data, usage };
  };
}
