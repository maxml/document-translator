# Probe: agents-sdk

Measures whether the JavaScript Agents SDK (`@openai/agents`) can be driven entirely through a model that this repository supplies, and what each runtime option adds to the stack. Feeds record 0002.

Rerun: `tools/probes/agents-sdk/run.sh` (needs Node and npm, and Python 3 with `venv` for part B; refuses to start when the load average is 20 or above). The committed output of the last run is `output/run-output.txt`. The script starts no server and no container; it installs its dependencies in this folder and builds its Python environment in a temporary directory that it removes.

## What the run asks

- An `Agent` with one tool is run twice against a scripted fake model that asks for the tool on its first turn and answers in text on its second: once with the fake supplied as a model provider on the `Runner` (the SDK's way of supplying every model), once as a model object on the `Agent` (the way `packages/improve` passes the gateway model). For each, the run prints the model calls the fake saw, the model calls the run reports, and the tool calls made.
- Every socket connection the process attempts is counted by a patched `Socket.connect`; `outbound` is the number to a host that is not local. The SDK's tracing export is off (`tracingDisabled: true`, as in `packages/improve`).
- A control run with tracing left on and a key present shows the counter sees an attempt when there is one. The control's connections are refused inside the probe, so nothing leaves the machine.
- Part B prints the install size of the JavaScript package and of the Python package `openai-agents` in a throwaway virtual environment.

## Limits of what was measured

- The fake is not the gateway. That every call of the product passes through the gateway is the code's property (`createGatewayModel` in `packages/llm`), tested by its own specs; this probe shows the SDK can be driven through a supplied model with no other path out.
- No real provider is called, so no behaviour of a real model is measured.
- Install sizes depend on the date and on the platform wheels the registry serves.
