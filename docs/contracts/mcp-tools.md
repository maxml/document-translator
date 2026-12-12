# mcp-tools

- Provider: the API application in `apps/api`, the endpoint `/mcp` (Streamable HTTP, stateless) and the tools of `apps/api/src/mcp`
- Consumers: Claude Code, Cursor and any client of the Model Context Protocol, authorized with a personal access token
- Guarantees: exactly three tools, `translate_document`, `get_translation` and `list_translations`; `translate_document` returns a job id at once and never waits for the translation, and without `text` it returns the one `curl` command that uploads a file through `POST /jobs` with the same token; `get_translation` returns the status, the text of a result up to `MCP_INLINE_RESULT_BYTES` and otherwise a download command, so no tool answer passes that limit; every tool runs as the account of the bearer token, the account is never an argument, and another account's job answers `job_not_found` exactly as a missing job does; a refusal is a tool error whose text holds the `code`, `status`, `message`, `detail` and `next_step` that the REST routes answer with for the same refusal; a request without a token, with an unknown, revoked or expired token answers 401 with `WWW-Authenticate: Bearer`, a blocked account answers 403 `account_blocked`, and an `Origin` outside the allowlist answers 403
- Specification: [the tools](../../apps/api/src/mcp/translator.tools.ts)
- Ticket: DT-042
- Last verified: 2026-12-12
- Conformance test: `apps/api/src/mcp/mcp.int.spec.ts::another account cannot read, list or learn of a job: the answer is the same as for a missing job`
