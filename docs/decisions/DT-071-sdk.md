section: Trade-offs taken knowingly
replaces: The Agents SDK in JavaScript

The brief names the Python package `openai-agents`. This service is written in TypeScript end to end, so a model stage would run inside the worker and share its transaction, ledger and budget code; a Python sidecar for one stage would add a second runtime, a second set of tests and a network hop inside the unit of recovery. In this delivery the model stage is not built, and the code does not use any agents SDK: the model gateway in `packages/llm` calls the Chat Completions endpoint through the `openai` package, pinned at 7.72.0, and nothing in the worker calls the gateway. Whether the JavaScript agents package would have lacked anything was not tried.
