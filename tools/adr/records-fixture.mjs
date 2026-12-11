import { makeTree } from './testkit.mjs';

export const SECTION_NAMES = [
  'Context and problem statement',
  'Decision drivers',
  'Considered options',
  'Decision outcome',
  'Pros and cons of the options',
  'Questions asked and results',
  'Not tested',
  'Known differences not measured',
  'Reproduce',
  'Links',
];
export const DECISION_SUBSECTIONS = [
  'Consequences',
  'Measured rows for the choice',
  'Measured rows against the choice',
  'Exposure to differences not measured',
];
export const FRONT_FIELDS = ['status', 'deciders', 'date', 'confidence'];

export function recordFile(number, slug = 'fixture-title') {
  return `${number}-${slug}.md`;
}

const lines = (...parts) => parts.join('\n');

const RECORD_FRONT = { status: 'accepted', deciders: 'Fixture Team', date: '2026-12-11', confidence: 'high' };
const TEMPLATE_FRONT = {
  status: 'proposed | accepted',
  deciders: '<names>',
  date: 'YYYY-MM-DD',
  confidence: 'high | medium | low',
};

const RECORD_BODIES = {
  'Context and problem statement': 'We need a queue for the fixture. The candidate alpha 1.2.3 (registry read 2026-12-10) is compared with beta and gamma.',
  'Decision drivers': '- Restart safety',
  'Considered options': lines('- alpha', '- beta', '- gamma'),
  'Decision outcome': 'Chosen option: alpha',
  Consequences: lines('- Good, alpha keeps restart rows exact.', '- Bad, alpha makes the first start slower.'),
  'Measured rows for the choice': '- Q1 alpha: 3 of 3 runs passed.',
  'Measured rows against the choice': '- Q2 alpha: 2 of 3 runs passed.',
  'Exposure to differences not measured': '- D1: exposed (yes); ticket: DT-050',
  'Pros and cons of the options': lines(
    '### alpha', '- Good, measured on Q1.', '- Bad, measured on Q2.', '',
    '### beta', '- Rejected because: beta needs a second service.', '',
    '### gamma', '- Rejected because: gamma has no restart support.',
  ),
  'Questions asked and results': lines(
    '| Question | Option | Result |',
    '| --- | --- | --- |',
    '| Q1 does a killed worker return its item | alpha | 3 of 3 passed |',
  ),
  'Not tested': '- Load above ten workers.',
  'Known differences not measured': '- D1: beta ships a dashboard and alpha does not.',
  Reproduce: 'Run `tools/probes/{probe}/run.sh`. The committed output is under `tools/probes/{probe}/output/`.',
  Links: '- Fixture link',
};

const TEMPLATE_BODIES = {
  ...Object.fromEntries([...SECTION_NAMES, ...DECISION_SUBSECTIONS].map((name) => [name, '<text>'])),
  Consequences: lines('- Good, <text>', '- Bad, <text>'),
  'Considered options': '- <option>',
  'Pros and cons of the options': lines('### <option>', '- Rejected because: <text>'),
};

function block(level, name, body) {
  return body === '' ? `${level} ${name}` : `${level} ${name}\n${body}`;
}

function render(titleLine, defaults, bodies, opts) {
  const front = { ...defaults, ...(opts.front ?? {}) };
  const over = opts.sections ?? {};
  const pick = (name) => (over[name] === undefined ? bodies[name] : over[name]);
  const head = ['---'];
  for (const field of FRONT_FIELDS) {
    if (front[field] !== null) head.push(`${field}: ${front[field]}`);
  }
  head.push('---', titleLine, '');
  const blocks = [];
  for (const name of SECTION_NAMES) {
    const body = pick(name);
    if (body === null) continue;
    const parts = [block('##', name, body)];
    if (name === 'Decision outcome') {
      for (const sub of DECISION_SUBSECTIONS) {
        const subBody = pick(sub);
        if (subBody !== null) parts.push(block('###', sub, subBody));
      }
    }
    blocks.push(parts.join('\n\n'));
  }
  return `${head.join('\n')}\n${blocks.join('\n\n')}\n`;
}

export function validRecord(opts = {}) {
  const { title = 'Use alpha for fixtures', probe = 'alpha' } = opts;
  const text = render('# {title}', RECORD_FRONT, RECORD_BODIES, opts);
  return text.replace(/\{(probe|title)\}/g, (_, key) => (key === 'probe' ? probe : title));
}

export function validTemplate(opts = {}) {
  return render('# NNNN Short title', TEMPLATE_FRONT, TEMPLATE_BODIES, opts);
}

export function probeFiles(name) {
  return {
    [`tools/probes/${name}/run.sh`]: '#!/bin/sh\nexit 0\n',
    [`tools/probes/${name}/output/result.txt`]: 'row 1\n',
  };
}

export function adrRepo(opts = {}) {
  const {
    records = { [recordFile('0001')]: validRecord() },
    probes = ['alpha'],
    template = validTemplate(),
    extra = {},
  } = opts;
  const files = {};
  for (const [file, text] of Object.entries(records)) files[`docs/adr/${file}`] = text;
  files['docs/adr/0000-template.md'] = template;
  for (const name of probes) Object.assign(files, probeFiles(name));
  Object.assign(files, extra);
  return makeTree(files);
}
