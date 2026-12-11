---
id: DT-066
title: Document the MCP recipe and prove it from a current editor client
status: proposed
priority: P0
size: M
risk: high
epic: EP-05
depends_on: [DT-042]
owns: [docs/mcp.md, tools/e2e/mcp/**, tools/token.sh, docs/evidence/mcp/**, docs/decisions/DT-066.md, docs/prompts/DT-066.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

A reader who has only `docs/mcp.md` and a running stack gets a token, adds the server to Claude Code or Cursor, and translates a document without opening the web interface. A script repeats those steps on every change, and one recorded run shows that a current release of a real editor client does the same.

## Context

The brief: "README gives the exact config and a three-step verification recipe", and before submitting, the "MCP server connects from a clean Claude Code or Cursor install using only your README. A document is translated end to end through MCP alone."

Two things are easy to leave out. The three steps start with a token, and a reader who must not use the web interface needs a way to get one; that is step 0 here. A scripted client proves the server, and a real editor may negotiate a newer protocol version than the script does; that is the recorded run here, made early enough that a mismatch is found in this ticket.

The server is DT-042. A bearer token on the REST routes is DT-049 A8. Why the door takes a personal access token is explained in DECISIONS.md, "A personal access token for MCP clients, no OAuth", and `docs/mcp.md` links to that heading where it introduces the token. The README copies the configuration and the recipe from `docs/mcp.md` (DT-070), and the tokens screen shows the same text beside a new token (DT-048 A2), so the three places are compared with one source.

## Acceptance

A1. The system shall give in `docs/mcp.md` the exact configuration for Claude Code and for Cursor and four numbered steps: step 0 creates an account and a token with one command and no web interface, step 1 adds the server with the token header, step 2 lists the tools, step 3 translates a document end to end and fetches the result. → command: `node tools/e2e/mcp/check-doc.mjs` exits 0 and prints the four steps and the two configurations found

A2. When `tools/token.sh` is run with an email and a password against the running stack, the system shall register or sign in the account over the REST API, create a personal access token and print it once to standard output, and shall write the token to no file and to no log. → test: tools/e2e/mcp/token.spec.mjs::the command prints a working token once and leaves no copy on disk or in the compose logs

A3. When the four steps are run by script against the compose stack started from a clean state, the system shall end with a job in the state `succeeded` and a translated file fetched through MCP calls alone. → command: `tools/e2e/mcp/run.sh` exits 0 and prints the id of a job in the state `succeeded` and the path of the translated file

A4. If a command or a configuration block in `docs/mcp.md` differs from what the script runs, then the system shall fail the check and name the block. → test: tools/e2e/mcp/check-doc.spec.mjs::a changed character in a documented command fails the check

A5. When a current release of an editor client is configured from `docs/mcp.md` alone on a profile with no earlier configuration, the system shall list the three tools in that client and complete one translation, and the run shall be recorded in `docs/evidence/mcp/` with the client name, its version, the latest version in the registry on that day, the negotiated protocol version, the date and the job id. → command: `node tools/e2e/mcp/check-evidence.mjs` exits 0 when a record exists, validates against `tools/e2e/mcp/evidence.schema.json` and its client version equals the latest version it records

A6. If the negotiated protocol version in a recorded run is not among the versions covered by the handshake test of DT-042, then the system shall fail the evidence check and name the version. → test: tools/e2e/mcp/check-evidence.spec.mjs::a record with a protocol version the server tests do not cover fails

## Test plan

A2 to A4 run against `docker compose up` with the engine stand-in, in the end-to-end workflow. The script uses the official client library and the commands extracted from the document, so the document cannot drift from what is run.

A5 is a manual run, because an editor client cannot be driven in CI. It is made with the release that is current on the day, on an empty profile directory, following the document and nothing else. The record is a durable file with a reader: A5's check reads it, and the final procedure (DT-098) repeats the run with both editors and compares.

A6 ties the manual run to the automated tests: a real client that negotiates a version the suite does not exercise turns this ticket red while there is still time to add the case in DT-042.

Mutation for A2: write the token to a file under the working directory; the token test goes red.

Mutation for A3: let the script fetch the result through the REST route; the run goes red on the assertion that only MCP calls were made after step 1.

Mutation for A4: change one flag in the documented command; the check goes red.

Mutation for A6: edit the record to a protocol version with no handshake case; the evidence check goes red.

## Must not

Put a real token, a password or an account email of a person into the document, the record or the repository. Describe a step that needs the web interface. Record a run made with a client that had earlier configuration for this server. Mark the recorded run as done from a scripted client.

## Out of scope

The server, its tools and its auth answers (DT-042). Token rules (DT-049). The README section that copies this document (DT-070). The tokens screen in the web interface (DT-048).

## Open questions

- Which editor client is used for the recorded run. Default: Claude Code, since it can be installed and driven from a terminal on the build machine; Cursor is covered by its configuration block here and by the final procedure. Access to a Cursor installation earlier would add a second record.
- Whether step 0 may create the account. Default: yes, registration is open in the first version, so one command covers both; a deployment with registration closed would use the administrator variables and the document says so.
