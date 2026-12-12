describe('LLM settings', () => {
  test('the llm slice declares the model and the cap with documented values', () => {
    const { llmSlice }: any = require('../../config/src/slices/llm')
    const { readSlice }: any = require('../../config/src/slices/slice')

    expect(Object.keys(llmSlice).sort()).toEqual([
      'LLM_JOB_CAP_MICROS',
      'LLM_MODEL',
    ])
    for (const variable of Object.values(llmSlice) as any[]) {
      expect(typeof variable.comment).toBe('string')
      expect(variable.comment.trim().length).toBeGreaterThan(0)
    }

    const defaults = readSlice(llmSlice, {})
    expect(typeof defaults.LLM_MODEL).toBe('string')
    expect(defaults.LLM_MODEL.length).toBeGreaterThan(0)
    expect(Number.isSafeInteger(defaults.LLM_JOB_CAP_MICROS)).toBe(true)
    expect(defaults.LLM_JOB_CAP_MICROS).toBeGreaterThanOrEqual(1)

    const configured = readSlice(llmSlice, {
      LLM_MODEL: 'm-x',
      LLM_JOB_CAP_MICROS: '123456',
    })
    expect(configured).toEqual({
      LLM_MODEL: 'm-x',
      LLM_JOB_CAP_MICROS: 123456,
    })

    for (const value of ['0', '-5', '1.5', 'abc']) {
      expect(() =>
        readSlice(llmSlice, { LLM_JOB_CAP_MICROS: value }),
      ).toThrow()
    }
    expect(() => readSlice(llmSlice, { LLM_MODEL: '   ' })).toThrow()
  })

  test('the price table has the default model with integer prices', () => {
    const { MODEL_PRICES: prices }: any = require('./index')
    const { llmSlice }: any = require('../../config/src/slices/llm')
    const { readSlice }: any = require('../../config/src/slices/slice')
    const defaultModel = readSlice(llmSlice, {}).LLM_MODEL

    expect(Object.keys(prices)).toContain(defaultModel)
    for (const price of Object.values(prices) as any[]) {
      expect(Number.isSafeInteger(price.inputMicrosPerMillion)).toBe(true)
      expect(price.inputMicrosPerMillion).toBeGreaterThanOrEqual(0)
      expect(Number.isSafeInteger(price.outputMicrosPerMillion)).toBe(true)
      expect(price.outputMicrosPerMillion).toBeGreaterThanOrEqual(0)
    }
  })

  test('the composition root takes the timeout, retries and backoff from the deadlines module', () => {
    const startup: any = require('../../../apps/worker/src/llm/startup')
    const { loadDeadlines }: any = require('../../config/src/deadlines')

    const supplied = startup.llmSettings({
      PROVIDER_TIMEOUT_S: '7',
      PROVIDER_RETRIES: '3',
      PROVIDER_BACKOFF_S: '0.5',
      LLM_MODEL: 'm-x',
      LLM_JOB_CAP_MICROS: '123456',
      OPENAI_API_KEY: 'sk-test-x',
    })
    expect(supplied).toEqual({
      model: 'm-x',
      capMicros: 123456,
      timeoutMs: 7000,
      retries: 3,
      backoffMs: 500,
      apiKey: 'sk-test-x',
    })
    expect(Object.keys(supplied).sort()).toEqual([
      'apiKey',
      'backoffMs',
      'capMicros',
      'model',
      'retries',
      'timeoutMs',
    ])

    const defaults = startup.llmSettings({})
    const base = loadDeadlines({}).base
    expect(defaults.timeoutMs).toBe(60000)
    expect(defaults.retries).toBe(1)
    expect(defaults.backoffMs).toBe(5000)
    expect(defaults.timeoutMs).toBe(base.PROVIDER_TIMEOUT_S * 1000)
    expect(defaults.retries).toBe(base.PROVIDER_RETRIES)
    expect(defaults.backoffMs).toBe(base.PROVIDER_BACKOFF_S * 1000)
    expect(defaults.apiKey).toBeNull()
    expect(startup.llmSettings({ OPENAI_API_KEY: '' }).apiKey).toBeNull()
    expect(startup.llmSettings({ OPENAI_API_KEY: '   ' }).apiKey).toBeNull()
    expect(startup.llmSettings({ PROVIDER_RETRIES: '0' }).retries).toBe(0)
  })

  test('the startup hook declares the stages and resolves with and without a key', async () => {
    const startup: any = require('../../../apps/worker/src/llm/startup')
    const { defineStage }: any = require('../../ledger/src')
    expect(Number.isFinite(startup.order)).toBe(true)

    const originalKey = process.env.OPENAI_API_KEY
    try {
      delete process.env.OPENAI_API_KEY
      await expect(startup.run()).resolves.toBeUndefined()
      process.env.OPENAI_API_KEY = 'sk-test-x'
      await expect(startup.run()).resolves.toBeUndefined()
    } finally {
      if (originalKey === undefined) {
        delete process.env.OPENAI_API_KEY
      } else {
        process.env.OPENAI_API_KEY = originalKey
      }
    }

    expect(() =>
      defineStage({ name: 'improve', onUnknownOutcome: 'outcome-unknown' }),
    ).not.toThrow()
    expect(() =>
      defineStage({ name: 'chat', onUnknownOutcome: 'outcome-unknown' }),
    ).not.toThrow()
    let code: unknown
    try {
      defineStage({ name: 'improve', onUnknownOutcome: 'resend' })
    } catch (error) {
      code = (error as any).code
    }
    expect(code).toBe('invalid_input')
  })

  test('the worker starts with the llm hook and no key', async () => {
    const { migratedDatabase }: any = require('../../db/test/helpers/database')
    const { startWorker }: any = require('../../../apps/worker/src/main')
    const startup: any = require('../../../apps/worker/src/llm/startup')
    const db = await migratedDatabase()
    const originalKey = process.env.OPENAI_API_KEY

    try {
      delete process.env.OPENAI_API_KEY
      const worker = await startWorker({
        databaseUrl: db.appUrl,
        handlers: [],
        hooks: [{
          id: 'llm',
          path: 'apps/worker/src/llm/startup.ts',
          module: startup,
        }],
      })
      expect(typeof worker.stop).toBe('function')
      await worker.stop()
    } finally {
      if (originalKey === undefined) {
        delete process.env.OPENAI_API_KEY
      } else {
        process.env.OPENAI_API_KEY = originalKey
      }
      await db.drop()
    }
  })
})
