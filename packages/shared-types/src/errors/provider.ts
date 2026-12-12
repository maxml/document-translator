// Error codes of the model gateway (packages/llm); messages are in provider.messages.json.
export const providerErrors = {
  provider_unavailable: { status: 503 },
  provider_timeout: { status: 504 },
  provider_quota: { status: 429 },
  provider_invalid_request: { status: 502 },
  provider_refused: { status: 422 },
  provider_not_configured: { status: 503 },
  provider_aborted: { status: 499 },
  stage_not_allowed: { status: 500 },
  invalid_config: { status: 500 },
};
