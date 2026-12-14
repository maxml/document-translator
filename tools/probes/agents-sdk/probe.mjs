// Probe: can the JavaScript Agents SDK be driven entirely through a model we supply?
// An Agent with one tool is run against a scripted fake that stands in for our gateway. For each way of supplying the
// model it prints the model calls the fake saw, the calls the run reports, and the tool calls made, and it counts every
// socket connection attempted by this process (a patched Socket.connect), so "no outbound" is measured, not asserted.
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { Agent, Runner, Usage, tool, getGlobalTraceProvider } from '@openai/agents';
import { z } from 'zod';

const LOCAL = new Set(['127.0.0.1', 'localhost', '::1']);
const attempts = { total: 0, nonLocal: 0, hosts: new Set() };
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function patched(...args) {
  const first = args[0];
  const host = typeof first === 'object' && first !== null ? (first.host ?? 'localhost') : (typeof args[1] === 'string' ? args[1] : 'localhost');
  attempts.total += 1;
  if (!LOCAL.has(host)) {
    attempts.nonLocal += 1;
    attempts.hosts.add('<non-local host>');
    // Refused here so that the control run sends nothing out; the attempt is what is counted.
    queueMicrotask(() => this.destroy(new Error('probe: non-local connection refused')));
    return this;
  }
  return realConnect.apply(this, args);
};

const sdk = JSON.parse(readFileSync(new URL('./node_modules/@openai/agents/package.json', import.meta.url), 'utf8')).version;
console.log(`@openai/agents ${sdk}`);

// The scripted fake: turn 1 asks for the tool, turn 2 answers in text. It counts what it was asked.
function scriptedModel(counter) {
  return {
    async getResponse(request) {
      counter.seen += 1;
      counter.toolsOffered = request.tools.map((t) => t.name);
      const usage = new Usage({ requests: 1, inputTokens: 10, outputTokens: 5, totalTokens: 15 });
      if (counter.seen === 1) {
        return { usage, output: [{ type: 'function_call', callId: 'call-1', name: 'look_up', arguments: '{"term":"cat"}', status: 'completed' }] };
      }
      return { usage, output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'done' }] }] };
    },
    async *getStreamedResponse() { throw new Error('the probe does not stream'); },
  };
}

function buildAgent(counter, model) {
  const lookUp = tool({
    name: 'look_up',
    description: 'Look a term up.',
    parameters: z.object({ term: z.string() }),
    execute: async ({ term }) => { counter.toolCalls += 1; return `entry for ${term}`; },
  });
  return new Agent({ name: 'probe-agent', instructions: 'Use the tool, then answer.', tools: [lookUp], ...(model === undefined ? {} : { model }) });
}

async function variant(label, make, runnerOptions) {
  const counter = { seen: 0, toolCalls: 0, toolsOffered: [] };
  const { agent, runner } = make(counter, runnerOptions);
  const before = { total: attempts.total, nonLocal: attempts.nonLocal };
  const result = await runner.run(agent, 'hello', { maxTurns: 5 });
  const reported = result.rawResponses.length;
  const requests = result.state.usage.requests;
  const toolItems = result.newItems.filter((item) => item.type === 'tool_call_item').length;
  console.log(`${label}: model calls the provider saw: ${counter.seen}`);
  console.log(`${label}: model calls the run reported: ${reported} (usage requests ${requests})`);
  console.log(`${label}: tool calls made: ${counter.toolCalls} (tool call items in the run ${toolItems})`);
  console.log(`${label}: final output: ${result.finalOutput}`);
  console.log(`${label}: connections attempted: ${attempts.total - before.total}, to a non-local host: ${attempts.nonLocal - before.nonLocal}`);
  return counter.seen === reported && reported === requests && counter.toolCalls === toolItems && counter.seen === 2;
}

const results = [];

// 1. A ModelProvider on the Runner (the SDK's documented way to supply every model), the agent names a model string.
results.push(await variant(
  'provider on the runner',
  (counter, options) => ({
    agent: buildAgent(counter, 'scripted-model'),
    runner: new Runner({ ...options, modelProvider: { async getModel() { return scriptedModel(counter); } } }),
  }),
  { tracingDisabled: true },
));

// 2. A model object on the Agent, which is how packages/improve passes the gateway model.
results.push(await variant(
  'model object on the agent',
  (counter, options) => ({ agent: buildAgent(counter, scriptedModel(counter)), runner: new Runner(options) }),
  { tracingDisabled: true },
));

const quietTotal = attempts.total;
const quietNonLocal = attempts.nonLocal;
console.log(`outbound: ${quietNonLocal}`);
console.log(`connections attempted in the two runs above, all hosts: ${quietTotal}`);

// 3. Control for the counter: the same run with the SDK's tracing export left on and a key present. The SDK then
// tries to reach its trace endpoint; the counter must see it, or the zero above would prove nothing.
process.env.OPENAI_API_KEY = 'sk-probe-not-a-real-key';
const control = { seen: 0, toolCalls: 0, toolsOffered: [] };
const controlRunner = new Runner({ tracingDisabled: false, modelProvider: { async getModel() { return scriptedModel(control); } } });
await controlRunner.run(buildAgent(control, 'scripted-model'), 'hello', { maxTurns: 5 });
await getGlobalTraceProvider().forceFlush().catch(() => undefined);
await new Promise((resolve) => setTimeout(resolve, 1500));
console.log(`control, tracing export left on: connections attempted to a non-local host: ${attempts.nonLocal - quietNonLocal}`);

const counterWorks = attempts.nonLocal - quietNonLocal > 0;
const ok = results.every(Boolean) && quietNonLocal === 0 && counterWorks;
console.log(ok ? 'verdict: counts equal, outbound 0, and the counter sees the control' : 'verdict: FAILED');
process.exit(ok ? 0 : 1);
