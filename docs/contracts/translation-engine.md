# translation-engine

- Provider: the engine adapter in `packages/engine`, in front of the translation engine container
- Consumers: the translation stage of the pipeline (DT-024), the memo (DT-029) which builds its key from `engineVersion`, the health report
- Guarantees: a translation carries `engineVersion` made of the image digest, the engine software version and a fingerprint of the language list, all read from the running engine: the language list on every call, the software version once per adapter and again when the language list changes; a call that timed out has left no request running in the engine, given the start window and the engine's own work limit; every call takes an abort signal; the error set is closed; an unsupported pair is refused before any translate request; an answer that fails the response check is returned as `answer_refused` with no text
- Specification: [the adapter interface and its result types](../../packages/engine/src/types.ts)
- Ticket: DT-028
- Last verified: 2026-12-11
- Conformance test: `packages/engine/src/adapter.int.spec.ts::a translation returns the engine version, and the same digest, models and input gave the same output in this run`
