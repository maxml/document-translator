# Documentation index

This is the index of the project documents. It answers "I want to know X, go to Y"; each fact lives in exactly one place.

## Start here

| I want to know | Go to | What it holds |
| --- | --- | --- |
| How to build, run, configure and test the product | [README](../README.md) | Product setup and usage instructions. |
| The rules for anyone who changes the code or works as an agent | [AGENTS.md](../AGENTS.md) | Code change and agent rules. |
| Why the product exists, in brief | [project brief](../memory/projectBrief.md) | A brief statement of the product's purpose. |
| The whole project in one page | [OVERVIEW.md](../OVERVIEW.md) | A derived digest that is regenerated and never edited. |

## How the system fits together

| I want to know | Go to | What it holds |
| --- | --- | --- |
| The architecture onboarding, components, the life of a job and the invariants | [architecture](../memory/architecture/README.md) | Architecture onboarding, components, job lifecycle and invariants. |
| The conventions and structural rules | [system patterns](../memory/systemPatterns.md) | System conventions and structural rules. |
| The technology with versions | [technology stack](../memory/techStack.md) | Technology and versions, generated from the manifests. |
| What a boundary between components is expected to do | [CONTRACTS.md](../CONTRACTS.md) | Generated contracts from one fragment per boundary. |
| The architecture diagrams | [diagrams](architecture/README.md) | Diagrams of the system architecture. |
| How to operate and recover the running system | [runbook](runbook/README.md) | Operating and recovery guidance. |

## Why things were decided

| I want to know | Go to | What it holds |
| --- | --- | --- |
| Why a technology was chosen, with the run that backs it | [decision records](adr/README.md) | Technology decisions and their supporting runs. |
| What was cut, the trade-offs, the measured cost and latency | [DECISIONS.md](../DECISIONS.md) | Scope cuts, trade-offs, measured cost and latency. |
| How AI was used to build the project | [PROMPTS.md](../PROMPTS.md) | Documentation of AI use in building the project. |
| The research reports and their sources | [research](research/README.md) | Research reports and source material. |
| The review rounds of the backlog | [review rounds](review/round-1.md) | Backlog review rounds. |

## What is being worked on

| I want to know | Go to | What it holds |
| --- | --- | --- |
| The list of work by epic | [backlog index](backlog/INDEX.md) | Backlog items grouped by epic. |
| The format of a work item and the rule for decision fragments | [backlog README](backlog/README.md) | Work item format and decision fragment rules. |
| The assessment brief | [brief](Stark_Future_SE_Assessment.md) | The assessment brief. |

## Which source answers which question

When two sources disagree, neither wins by rank; the disagreement is written down as a finding and resolved.

| Question | Source | Where |
| --- | --- | --- |
| What the system does now | The code and its tests | [the code](../apps/api/package.json) |
| What a boundary is expected to do | The contract | [CONTRACTS.md](../CONTRACTS.md) |
| Why something was decided | The decision record | [decision records](adr/README.md) |
| Where to go for a topic | This index | [documentation index](README.md) |
| How the system fits together | The architecture onboarding | [architecture](../memory/architecture/README.md) |
| What is being worked on | The backlog | [backlog index](backlog/INDEX.md) |
