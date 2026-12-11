// The set of engine error codes is closed; every code needs an entry in engine.messages.json.
export const engineErrors = {
  engine_unavailable: { status: 503 },
  engine_timeout: { status: 504 },
  engine_invalid_request: { status: 400 },
  engine_bad_output: { status: 502 },
  aborted: { status: 499 },
  unsupported_language_pair: { status: 422 },
};
