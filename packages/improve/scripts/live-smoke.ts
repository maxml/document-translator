// One real agent run with one tool call, for a manual check only. Never run by a test or by CI.
//
//   OPENAI_API_KEY=... LIVE_SPEND_OK=1 pnpm --filter @document-translator/improve smoke:live
//
// It asks the real provider through the same model adapter the worker uses (createGatewayModel) with a gateway shim
// that has no ledger, so it proves the SDK, the tool loop and the provider wire format, and prints the billed tokens
// and the price. The ledger path is covered by the integration specs on the fake provider.
import { Agent, Runner, tool } from '@openai/agents';
import { z } from 'zod';
import { createGatewayModel, createOpenAiProvider, MODEL_PRICES } from '@document-translator/llm';
import type { Gateway } from '@document-translator/llm';

async function main(): Promise<void> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey || process.env.LIVE_SPEND_OK !== '1') {
    console.error('Set OPENAI_API_KEY and LIVE_SPEND_OK=1. Nothing was sent.');
    process.exit(2);
  }
  const model = process.env.LLM_MODEL?.trim() || 'gpt-6-luna';
  const provider = createOpenAiProvider({ apiKey });
  let inputTokens = 0;
  let outputTokens = 0;
  let requests = 0;
  const gateway: Gateway = {
    readiness: () => ({ model_provider: { status: 'ok' } }),
    async complete(input) {
      requests += 1;
      const answer = await provider.complete(
        {
          model,
          prompt: input.prompt,
          maxOutputTokens: input.maxOutputTokens,
          ...(input.messages === undefined ? {} : { messages: input.messages }),
          ...(input.tools === undefined ? {} : { tools: input.tools }),
        },
        { signal: input.signal ?? new AbortController().signal, timeoutMs: 30_000 },
      );
      if (answer.kind !== 'completed') return { ok: false, code: 'provider_refused', attempts: 1 };
      inputTokens += answer.usage?.inputTokens ?? 0;
      outputTokens += answer.usage?.outputTokens ?? 0;
      return { ok: true, text: answer.text, toolCalls: answer.toolCalls ?? [], attempt: 1, attempts: 1, usage: answer.usage ?? {}, costMicros: null };
    },
  };
  let toolCalls = 0;
  const lookup = tool({
    name: 'lookup_term',
    description: 'How an earlier sentence of the document translated a term.',
    parameters: z.object({ term: z.string() }),
    execute: async ({ term }) => {
      toolCalls += 1;
      return JSON.stringify([{ source: `the ${term}`, translation: 'the Ukrainian word for it' }]);
    },
  });
  const agent = new Agent({
    name: 'smoke',
    instructions: 'Call lookup_term once with the term "invoice", then answer "done".',
    model: createGatewayModel({ gateway, held: null, jobId: 'smoke', subjectId: 'smoke', stage: 'improve', maxOutputTokens: 200 }),
    tools: [lookup],
  });
  await new Runner({ tracingDisabled: true }).run(agent, 'go', { maxTurns: 4 });
  const price = MODEL_PRICES[model];
  const micros = price === undefined ? null : Math.ceil((inputTokens * price.inputMicrosPerMillion + outputTokens * price.outputMicrosPerMillion) / 1e6);
  console.log(JSON.stringify({ model, requests, toolCalls, inputTokens, outputTokens, costMicros: micros }));
  if (toolCalls < 1) process.exit(1);
}

void main();
