# How AI was used to build this

This file is a log, kept from the first hour of the project. It records what I delegated to AI, what I decided myself, and where one of us overruled the other. It is updated as the work goes on, so later entries may reverse earlier ones.

## Setup

I work with Claude Code as a conductor in the terminal. The conductor reads, plans and briefs; it does not get the last word on product decisions. Bulk work goes to subagents with a written brief and a narrow scope. Anything a subagent reports is treated as a claim until a second model from a different family has attacked it and each of its findings has been ruled on separately.

Models and what each does:

| Role | Model | Why this one |
| --- | --- | --- |
| Conductor: briefs, rulings on review findings, final wording | Claude Fable 5.2 | Holds the whole project in context |
| Research authors and executors | Claude Sonnet 5.5 | Collects sources and runs probes; cheap enough to run six in parallel |
| Independent fact-check and hostile review | GPT-6.1 (a different model family) | A reviewer from the author's own family tends to agree with it |
| Judge for the golden dataset | Claude Opus | Different family from the OpenAI model whose output it scores |
| Final compliance audit | Claude Opus, fresh context | Has seen none of the build sessions |

## What I delegated

- Reading the brief and my own earlier projects for parts worth reusing, then mapping them.
- Six research packages run in parallel, each with a brief written before any search: translation engine, PDF translation project, YouTube transcript source, untrusted uploads with attack and load testing, technology choices, Stark branding. Search engines with model answers were used for leads only. A claim stays in a report only if the author opened the primary source or ran the thing.
- Drafting the backlog tickets and the ADRs.

## What I decided myself

- Who the product is for: people who run the same YouTube channel in several languages.
- The translation itself is done by a deterministic machine translation engine. The LLM improves that draft and answers in chat, which are the places a deterministic tool cannot cover.
- No paragraph store for past translations. Requests to the engine are memoized instead.
- PDF handling comes from an existing open source project attached as a git submodule. I do not write a PDF layout engine.
- Submodules stay. The README gives the clone command.
- Accounts and authorization are in the first version, for the web app and for the MCP server.
- The second input format is Markdown.

## Where I overruled the AI

1. Translation by LLM. The AI read the brief literally ("Translates the content using an LLM") and proposed sending every chunk to a chat model through a free OpenAI-compatible provider. I rejected it. Machine translation was a solved, cheap, repeatable problem before LLMs, and a model that rewrites a 200-page document is slow, expensive and different on every run. The LLM is kept for the part where it adds something: fixing terminology, context and tone in the draft.
2. Translation memory. The AI proposed storing translated paragraphs so the same paragraph never costs twice. I rejected the store: maintaining it would cost more than sending the text again. A memoize table keyed by the request does the useful part of that job.
3. Submodules. The AI wanted them limited to documentation tooling, because a reviewer may clone without `--recurse-submodules`. I kept them for runtime parts as well. Reusing a maintained project beats rewriting it, and the clone command is one line in the README.
4. PDF experiments. The AI planned to compare three ways of rewriting a PDF by its own experiments. I replaced that with a search for an existing project that already does it.
5. Scope. The AI proposed cutting chat, object storage and several other items before any research was done. I postponed the cut until the research packages show what each item costs.
6. Accounts. The AI suggested skipping sign-in because the brief does not ask for it. I kept it: blocking a sender of a malicious file needs an identity.

7. Stack choices from the research package. The research author recommended a Vite single-page app, plain pnpm workspaces and a hand-written queue table. I chose Next.js for its larger support base, Nx because my starter already uses it and that gets the skeleton up faster, and the pg-boss library for the queue: it uses the same locking idea and leaves less code of ours to maintain.
8. New official NestJS packages. The AI advised against the official MCP, storage and idempotency packages because they were six days old. I took them: they come from the framework's own maintainers, and a first-party package is a better bet than our own glue for the same job.

## Where the AI overruled itself or was corrected by evidence

1. Reusing my earlier LLM layer. One of my projects already has a provider layer with budgets and retries. The AI recommended against lifting it, because it drives a command line client as a subprocess, and this brief asks for the OpenAI Agents SDK. That was right and I agreed.
2. Copying my earlier ADRs. My starter repository has ADRs for the stack. The AI checked them and found that the ones for the backend framework, the ORM, the database and the frontend describe the chosen option without arguing against the alternatives. They are being rewritten here from fresh research.
3. Chunk overlap. Chunking advice for retrieval says to overlap chunks. The AI dropped it for translation after working through what it would do: overlapping text would be translated twice and appear twice in the output. A neighbouring chunk is passed as read-only context.

## Failures worth recording

- The first version of the backlog carried a tracker import file that had no business in a public repository. It was removed, and the commit was rewritten while the repository was still private.
- The research subagents were briefed to write their own report files. The tool refused them that one file, so the conductor writes each report from the text the subagent returns. The reports say so.
- The first branding pass proposed the company's own typefaces. They are served from the company site with no open licence, so they cannot be committed to a public repository.
