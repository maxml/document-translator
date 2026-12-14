import { deadlinesSlice } from '../slices/deadlines';
import { loadDeadlines } from './index';

// A literal copy of the base table of the ticket. It is typed here on purpose: the module and the table must agree.
const BASE = {
  QUEUE_EXPIRY_S: 60,
  QUEUE_SUPERVISION_INTERVAL_S: 5,
  QUEUE_HEARTBEAT_INTERVAL_S: 15,
  FENCED_TX_ROWS: 200,
  FENCED_TX_OVERHEAD_S: 6,
  FENCED_TX_PER_ROW_S: 0.02,
  FENCED_TX_CONNECTION_WAIT_S: 4,
  STOP_GRACE_PERIOD_S: 30,
  RUN_REAPER_INTERVAL_S: 30,
  ENGINE_TIMEOUT_S: 60,
  ENGINE_WORK_LIMIT_S: 50,
  ENGINE_RETRIES: 1,
  ENGINE_BACKOFF_S: 5,
  MEMO_CLAIM_LEASE_S: 75,
  PROVIDER_TIMEOUT_S: 60,
  PROVIDER_RETRIES: 1,
  PROVIDER_BACKOFF_S: 5,
  TURN_CAP_PER_BLOCK: 6,
  FLAGGED_BLOCKS_PER_UNIT: 4,
  PDF_TRANSLATOR_TIMEOUT_S: 300,
  BRIDGE_MARGIN_S: 20,
  PDF_STARTUP_S: 360,
  PDF_PER_PAGE_S: 15,
  PDF_VERIFICATION_S: 60,
  JOB_OVERHEAD_S: 300,
  PAGE_CEILING: 400,
  TEXT_JOB_MAX_DEADLINE_S: 7200,
  TEXT_FILE_CEILING_BYTES: 170000,
  TEXT_UNIT_ALLOWANCE_S: 2,
  PREPARE_ALLOWANCE_S: 120,
  PREPARE_BYTES_PER_UNIT: 100,
  HANDLER_FINALIZE_S: 120,
  HANDLER_INSPECT_UPLOAD_S: 180,
  HANDLER_TRANSCRIPT_FETCH_S: 120,
  HANDLER_CHAT_TURN_S: 300,
  SANDBOX_DEADLINE_S: 30,
  SCANNER_DEADLINE_S: 60,
  TRANSCRIPT_FETCH_TIMEOUT_S: 45,
  TRANSCRIPT_FETCH_RETRIES: 1,
  TRANSCRIPT_FETCH_BACKOFF_S: 5,
  HEADER_DEADLINE_S: 10,
  BODY_DEADLINE_S: 300,
  CONNECTION_CHECK_S: 1,
  UPLOAD_LEASE_S: 60,
  UPLOAD_RENEW_INTERVAL_S: 20,
  UPLOAD_REAPER_INTERVAL_S: 30,
  HEALTH_CHECK_INTERVAL_S: 15,
};

// The derived values that take no argument, with the results the ticket states.
const DERIVED_FIXED = {
  fencedTransactionTimeoutS: 10,
  engineCallS: 65,
  modelCallS: 125,
  bridgeDeadlineS: 280,
  bridgeImprovementBudgetS: 140,
  unitHandlerDeadlineS: 3200,
  prepareHandlerDeadlinePdfS: 130,
};

// Names an operator could try to set a derived value with.
const DERIVED_ENV_ATTEMPTS: Record<string, string> = {
  BRIDGE_IMPROVEMENT_BUDGET_S: '1',
  BRIDGE_DEADLINE_S: '1',
  ENGINE_CALL_S: '1',
  MODEL_CALL_S: '1',
  FENCED_TX_TIMEOUT_S: '1',
  FENCED_TRANSACTION_TIMEOUT_S: '1',
  HANDLER_UNIT_S: '1',
  HANDLER_PREPARE_S: '1',
  HANDLER_PDF_RUN_S: '1',
  PDF_RUN_DEADLINE_S: '1',
  PDF_JOB_DEADLINE_S: '1',
  TEXT_JOB_DEADLINE_S: '1',
};

describe('the shipped module equals the two tables', () => {
  const d = loadDeadlines({});

  it('ships exactly the 46 base values of the table, and no variable besides them', () => {
    expect(Object.keys(deadlinesSlice).sort()).toEqual(Object.keys(BASE).sort());
    expect(d.base).toEqual(BASE);
  });

  it('gives every variable its shipped value as the local value', () => {
    for (const [name, value] of Object.entries(BASE)) {
      expect({ name, local: Number((deadlinesSlice as Record<string, { local?: string }>)[name]?.local) }).toEqual({
        name,
        local: value,
      });
    }
  });

  it('computes the derived values with no argument', () => {
    for (const [name, value] of Object.entries(DERIVED_FIXED)) {
      expect({ name, value: (d as unknown as Record<string, number>)[name] }).toEqual({ name, value });
    }
    expect(d.fixedHandlerDeadlineS).toEqual({
      finalize: 120,
      'inspect-upload': 180,
      'transcript-fetch': 120,
      'chat-turn': 300,
      unit: 3200,
    });
  });

  it('computes the PDF deadlines for 3, 200 and 400 pages', () => {
    expect([3, 200, 400].map((p) => d.pdfRunDeadlineS(p))).toEqual([405, 3360, 6360]);
    expect([3, 200, 400].map((p) => d.pdfRunHandlerDeadlineS(p))).toEqual([465, 3420, 6420]);
    expect([3, 200, 400].map((p) => d.pdfJobDeadlineS(p))).toEqual([1230, 7140, 13140]);
  });

  it('computes the prepare and job deadlines of text files by size', () => {
    expect(d.prepareHandlerDeadlineTextS(20000)).toBe(130);
    expect(d.prepareHandlerDeadlineTextS(170000)).toBe(210);
    expect(d.textJobDeadlineS(20000)).toBe(4030);
    expect(d.textJobDeadlineS(170000)).toBe(7110);
  });

  it('turns a size that is not a round number of units: 20,480 bytes is 205 units in 2 batches', () => {
    expect(d.prepareHandlerDeadlineTextS(20480)).toBe(140);
    // 140 + 3200 + 205 * 2 + 300
    expect(d.textJobDeadlineS(20480)).toBe(4050);
  });

  it('puts the exact edge of the 2 hour maximum at 174,500 bytes', () => {
    expect(d.textJobDeadlineS(174500)).toBe(7200);
    expect(d.textJobDeadlineS(174501)).toBe(7202);
    expect(d.prepareHandlerDeadlineTextS(0)).toBe(120);
  });

  it('refuses a run deadline above the page ceiling and arguments that are not counts', () => {
    expect(() => d.pdfRunDeadlineS(401)).toThrow('pages (401) exceeds PAGE_CEILING (400)');
    expect(() => d.pdfRunHandlerDeadlineS(401)).toThrow(/PAGE_CEILING/);
    expect(() => d.pdfJobDeadlineS(401)).toThrow(/PAGE_CEILING/);
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(() => d.pdfRunDeadlineS(bad)).toThrow(/pages/);
    }
    for (const bad of [-1, 1.5, Number.NaN]) {
      expect(() => d.textJobDeadlineS(bad)).toThrow(/bytes/);
      expect(() => d.prepareHandlerDeadlineTextS(bad)).toThrow(/bytes/);
    }
  });

  it('knows exactly seven handler kinds, and no property of an object counts as one', () => {
    for (const kind of ['finalize', 'inspect-upload', 'transcript-fetch', 'chat-turn', 'unit', 'prepare', 'pdf-run']) {
      expect({ kind, has: d.hasHandlerDeadline(kind) }).toEqual({ kind, has: true });
    }
    for (const kind of ['', 'mystery', 'constructor', 'toString', '__proto__', 'Unit']) {
      expect({ kind, has: d.hasHandlerDeadline(kind) }).toEqual({ kind, has: false });
    }
  });
});

describe('a derived value cannot be overridden', () => {
  it('ignores an environment variable named like a derived value', () => {
    const shipped = loadDeadlines({});
    const attempted = loadDeadlines(DERIVED_ENV_ATTEMPTS);
    expect(attempted.base).toEqual(shipped.base);
    for (const name of Object.keys(DERIVED_FIXED)) {
      expect({ name, value: (attempted as unknown as Record<string, number>)[name] }).toEqual({
        name,
        value: (DERIVED_FIXED as Record<string, number>)[name],
      });
    }
    expect(attempted.pdfRunDeadlineS(3)).toBe(405);
    expect(attempted.textJobDeadlineS(170000)).toBe(7110);
    expect(Object.keys(deadlinesSlice).some((n) => n in DERIVED_ENV_ATTEMPTS)).toBe(false);
  });

  it('has no setter: the object, the base copy and the handler table are frozen', () => {
    const d = loadDeadlines({});
    const loose = d as unknown as Record<string, unknown>;
    expect(() => {
      loose.bridgeImprovementBudgetS = 1;
    }).toThrow(TypeError);
    expect(() => {
      loose.engineCallS = 1;
    }).toThrow(TypeError);
    expect(() => {
      (d.base as Record<string, number>).QUEUE_EXPIRY_S = 1;
    }).toThrow(TypeError);
    expect(() => {
      (d.fixedHandlerDeadlineS as Record<string, number>).finalize = 1;
    }).toThrow(TypeError);
    expect(d.bridgeImprovementBudgetS).toBe(140);
    expect(d.base.QUEUE_EXPIRY_S).toBe(60);
    expect(d.fixedHandlerDeadlineS.finalize).toBe(120);
  });

  it('counts the timeout of an engine call once, whatever the number of retries', () => {
    expect([0, 1, 3].map((n) => loadDeadlines({ ENGINE_RETRIES: String(n) }).engineCallS)).toEqual([65, 65, 65]);
  });

  it('derives the values from the base values it is given, so a base value moves its derived values', () => {
    const d = loadDeadlines({ MEMO_CLAIM_LEASE_S: '85', PDF_TRANSLATOR_TIMEOUT_S: '310' });
    expect(d.bridgeDeadlineS).toBe(290);
    expect(d.bridgeImprovementBudgetS).toBe(290 - 85 - 65);
    expect(d.unitHandlerDeadlineS).toBe(85 + 65 + 3000 + 60);
  });
});
