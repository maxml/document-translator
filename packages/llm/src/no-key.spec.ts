import { DependencyHealth } from '../../shared-types/src/health';
import { callInput, makeGateway, testing } from '../test/llm-helpers';

const ID = '00000000-0000-4000-8000-0000000000aa';
const TYPED_RESULT = { ok: false, code: 'provider_not_configured', attempts: 0 };

function makeFence(): any {
  const calls: Array<{ held: unknown; rows: unknown }> = [];
  return {
    calls,
    fencedWrite: async (held: unknown, rows: unknown) => {
      calls.push({ held, rows });
      throw new Error('the fence must not be called');
    },
  } as any;
}

describe('no provider key', () => {
  it('without a key the gateway returns a typed result and readiness names the check', async () => {
    const fence = makeFence();
    const gateway: any = makeGateway(fence, null);
    const readiness = gateway.readiness();

    expect(readiness).toEqual({
      model_provider: { status: 'degraded', error: 'provider_not_configured' },
    });
    expect(DependencyHealth.safeParse(readiness.model_provider).success).toBe(true);
    await expect(gateway.complete(callInput(ID))).resolves.toStrictEqual(TYPED_RESULT);
    expect(fence.calls).toHaveLength(0);
  });

  it('every call gets the typed result, for improve and chat, repeatedly', async () => {
    const fence = makeFence();
    const gateway: any = makeGateway(fence, null);

    for (let index = 0; index < 5; index += 1) {
      const stage = index % 2 === 0 ? 'improve' : 'chat';
      const input = callInput(ID, {
        stage,
        subjectId: `subject-${index}`,
      });
      await expect(gateway.complete(input)).resolves.toStrictEqual(TYPED_RESULT);
      expect(fence.calls).toHaveLength(0);
    }
  });

  it('a gateway with a provider reports an ok readiness', () => {
    const fence = makeFence();
    const gateway: any = makeGateway(fence, testing().createFakeProvider([]));
    const readiness = gateway.readiness();

    expect(readiness).toEqual({ model_provider: { status: 'ok' } });
    expect(DependencyHealth.safeParse(readiness.model_provider).success).toBe(true);
  });

  it('a gateway with no provider is built without throwing and without touching the fence', () => {
    const fence = makeFence();
    let gateway: any;

    expect(() => {
      gateway = makeGateway(fence, null);
    }).not.toThrow();
    expect(fence.calls).toHaveLength(0);
    expect(gateway.readiness()).toEqual({
      model_provider: { status: 'degraded', error: 'provider_not_configured' },
    });
    expect(fence.calls).toHaveLength(0);
  });

  it('the typed result is a plain value that serializes', async () => {
    const gateway: any = makeGateway(makeFence(), null);
    const result = await gateway.complete(callInput(ID));

    expect(result).toStrictEqual(TYPED_RESULT);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });
});
