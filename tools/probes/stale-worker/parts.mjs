export const FULL = { check: true, lock: true, count: true };
export const NONE = { check: false, lock: false, count: false };

export const ROWS = [
  { id: 'R1',
    label: 'check and affected-row count removed together',
    parts: { check: false, lock: true, count: false },
    expected: 'red',
    tag: '' },
  { id: 'R2',
    label: 'lock and affected-row count removed together',
    parts: { check: true, lock: false, count: false },
    expected: 'red',
    tag: '' },
  { id: 'R3',
    label: 'check removed alone',
    parts: { check: false, lock: true, count: true },
    expected: 'red',
    tag: '' },
  { id: 'R4',
    label: 'lock removed alone',
    parts: { check: true, lock: false, count: true },
    expected: 'red',
    tag: '' },
  { id: 'R5',
    label: 'affected-row count removed alone',
    parts: { check: true, lock: true, count: false },
    expected: 'green',
    tag: 'second fence' },
];

export function colour(assertions) {
  return assertions.some((assertion) => assertion.ok === false) ? 'red' : 'green';
}

export function describeParts(parts) {
  return `check=${parts.check ? 'on' : 'off'} lock=${parts.lock ? 'on' : 'off'} count=${parts.count ? 'on' : 'off'}`;
}

export function tally(assertions) {
  let pass = 0;
  let red = 0;
  for (const assertion of assertions) {
    if (assertion.ok === false) red++;
    else pass++;
  }
  return { pass, red };
}
