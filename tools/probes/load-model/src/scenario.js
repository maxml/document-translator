// k6 script: the same health route under a closed or an open arrival model.
// MODEL=closed: 5 looping virtual users (each waits for its response before the next request).
// MODEL=open:   constant arrival rate of 50 iterations per second, whatever the server does.
// MAXVUS caps the virtual users of the open model; arrivals that find none free are dropped iterations.
import http from 'k6/http';

const BASE = __ENV.BASE || 'http://127.0.0.1:3217';
const MODEL = __ENV.MODEL || 'open';
const MAXVUS = Number(__ENV.MAXVUS || 400);

const scenarios = {
  closed: { executor: 'constant-vus', vus: 5, duration: '20s' },
  open: {
    executor: 'constant-arrival-rate',
    rate: 50,
    timeUnit: '1s',
    duration: '20s',
    preAllocatedVUs: MAXVUS,
    maxVUs: MAXVUS,
  },
};

export const options = {
  scenarios: { health: scenarios[MODEL] },
  summaryTrendStats: ['med', 'p(95)', 'max'],
};

export default function () {
  http.get(`${BASE}/health`);
}

// One line on stdout, read by report.mjs from the container log.
export function handleSummary(data) {
  const m = data.metrics;
  const failed = m.http_req_failed ? m.http_req_failed.values.passes : 0;
  const row = {
    model: MODEL,
    maxVUs: MODEL === 'open' ? MAXVUS : 5,
    requests: m.http_reqs.values.count,
    median_ms: m.http_req_duration.values.med,
    p95_ms: m.http_req_duration.values['p(95)'],
    max_ms: m.http_req_duration.values.max,
    dropped_iterations: m.dropped_iterations ? m.dropped_iterations.values.count : 0,
    failed_requests: failed,
  };
  return { stdout: `RESULT ${JSON.stringify(row)}\n` };
}
