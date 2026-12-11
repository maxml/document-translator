// Job lifecycle states, in the order a job normally moves through them.
export const JOB_STATES = [
  'received',
  'checking',
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
] as const;

export type JobState = (typeof JOB_STATES)[number];

// States a job never leaves once it has reached them.
export const TERMINAL_JOB_STATES: readonly JobState[] = ['succeeded', 'failed', 'cancelled'];

// Allowed transitions: one key per state, listing the states it may move to.
// The same table is written once more in the SQL function `transition_job`
// (the database is the authority); a test compares the two for all 49 pairs.
export const JOB_TRANSITIONS: Readonly<Record<JobState, readonly JobState[]>> = {
  received: ['checking', 'failed', 'cancelled'],
  checking: ['queued', 'failed', 'cancelled'],
  queued: ['running', 'failed', 'cancelled'],
  running: ['succeeded', 'failed', 'cancelled'],
  succeeded: [],
  failed: [],
  cancelled: [],
};
