# Architecture

## Overview

**slack-gate** is the entry point for all Slack traffic in an agent network. A
Slack event arrives at a stateless Worker, which verifies it, classifies it, and starts
a durable Workflow. The Workflow resolves which agents the event woke, dispatches an A2A
task to each, and posts their replies back to Slack. Agents never talk to Slack
themselves, and Slack never reaches an agent directly — that crossing is what gives the
gate its name.

Everything an agent turn does happens asynchronously inside a Workflow. The `fetch`
handler only verifies, classifies, and acks, because Slack's ack budget is 3 seconds and
a model call is not.

---

## Request entry points

`src/server.ts` is the Worker entry module. It exports the Workflow and Durable Object
classes Cloudflare resolves `class_name` against, and routes these paths:

| Method + path                                                      | Handler                                                                                            |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `GET /.well-known/jwks.json`                                       | The gate's Ed25519 **public** JWKS, for remote agents verifying its tokens                         |
| `POST /slack/events`                                               | Slack Events ingest — verify signature, classify, start a Workflow, ack                            |
| `POST /slack/interactivity`                                        | Slack Interactivity — button clicks, selects, and modal submissions from human-in-the-loop prompts |
| `POST /a2a/notifications`                                          | Every agent's push callback — remote and built-in — delivering its A2A Task                        |
| `GET /icons/{name}/{key}.{ext}`                                    | Agent avatars, forwarded to the `AvatarStore` Durable Object                                       |
| `/agents/a2a`, `/agents/jwks.json`, `/.well-known/agent-card.json` | The built-in agents' core A2A edge: JSON-RPC, card-signing JWKS, stub card                         |

The JWKS path and the notifications path are both imported from
`@dynamicagents/g2a-protocol`, so the agent side and this side spell them identically.

A `scheduled` handler runs on the nightly cron (`0 0 * * *`), starting the reconcile and
maintenance Workflows.

---

## Components

### Built-in agents (`@dynamicagents/agents-core` tenants)

Two agents ship in this repo, built on [`@dynamicagents/agents-core`](https://github.com/dynamicagents/agents-core)
and the `think` harness from
[`@dynamicagents/agents-harnesses`](https://github.com/dynamicagents/agents-harnesses) — the same foundation a remote agent from
`Looping-AI/coding-agents` stands on. Each is a core **tenant** (`src/agents/<tenant>/`):

- a **task host** that owns its A2A tasks;
- an **identity** (core's step agent), one per instance key, which runs each task's job
  and holds what all of its conversations share: its Definition, its memory and the
  documents it writes;
- a **session** per A2A context, a facet of the identity, where the model runs. A
  message that reaches a busy session steers the run in progress.

What is the gate's own is the soul (the Definition's default), the model and the tools.
The turn, `ask_user`, memory, cancellation, retries, compaction and delivery are core's.
Core also offers a model the tools to edit its own Definition, and the built-ins withhold
every one that changes it (`src/agents/session.ts`), keeping `definition_read`.

A document a built-in writes is a repository in the `ARTIFACTS` namespace (Cloudflare
Artifacts), served from this Worker under `/a/<kind>/<token>` by core's
`handleArtifactRoute`. The link's token is signed with `A2A_SIGNING_KEY` and names what it
opens, so the route reads nothing else.

| Tenant       | Instance key             | Scope                                                                                                           |
| ------------ | ------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `admin`      | `admin`                  | One. Registry CRUD through admin tools; anyone in the admin channel may use them.                               |
| `onboarding` | `onboarding:{dmChannel}` | One per direct-message channel. A DM concierge — it routes people with words, and can ask for a directory sync. |

They are reached **the way a remote agent is**: dispatch mints the same gate
JWT and sends the same accept-first `SendMessage`, and the reply comes back as a
signed push to `/a2a/notifications`. Only two things differ. The endpoint is derived
from the public URL (`/agents/a2a`) rather than registered, and dispatch hands the
request to the mounted core edge (`src/agents/worker.ts`) in-process instead of
dialing it. The callback is verified against the built-ins' own `A2A_SIGNING_KEY`.
The mounted tenants accept only an identity the gate minted for a built-in, so a
remote agent registered against this origin cannot reach the admin's tools.

Avatars the admin generates live in a separate `AvatarStore` Durable Object, served
at `/icons/…`.

### Remote (custom) agents

Any other registered agent runs outside this codebase and is reached over HTTP at its
registered `a2aEndpoint`. Registration verifies the agent's **signed AgentCard** and pins
its signing identity (`src/a2a/card-verify.ts`), and the endpoint is checked against an
org-wide domain allowlist plus SSRF policy (`src/a2a/endpoint.ts`). Dispatch mints a
short-lived EdDSA JWT naming the calling agent instance, which the remote verifies against
the public JWKS above.

Because a remote's generation can be long, it does not reply on the dispatch response: it
POSTs its terminal Task to `/a2a/notifications`, authenticated by its pinned card key plus
a per-task token.

---

## Workflows

The gate's own Workflows are bound in `wrangler.jsonc` and live in `src/workflows/`:

| Workflow              | Started by                               | Does                                                                                                                       |
| --------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `MessageWorkflow`     | a classified Slack message               | Resolves targets, joins the message onto any task an agent has open in its thread, dispatches one A2A task per other agent |
| `LifecycleWorkflow`   | membership / team-join events            | Keeps the D1 registry in step with Slack membership                                                                        |
| `ReactionWorkflow`    | a trigger message's agents starting work | Owns the 🛑 reaction's removal and **each agent's own** processing deadline; cancels tasks that overrun                    |
| `CancelWorkflow`      | a 🛑 stop reaction                       | Cancels every non-terminal task that trigger message woke, then confirms                                                   |
| `ReconcileWorkflow`   | nightly cron                             | Convergence backstop — repairs registry drift against Slack reality                                                        |
| `MaintenanceWorkflow` | nightly cron                             | Expires human-in-the-loop prompts past their TTL and sweeps resolved rows                                                  |

Each built-in tenant also runs its tasks on core's `OneStepWorkflow`, one binding
(`ONE_STEP_WORKFLOW`) shared by both, started by its task host, not by the gate.

---

## Message routing

Routing is resolved in `src/router/` against the D1 registry, not hardcoded by channel
type. The gate does not decide who replies — it fans the turn out to every agent the
event woke, and each agent classifies internally whether to respond.

Each agent carries its own `notify_on` setting, and `agent_channels` says which channels
it is allowed on:

- An agent on the channel whose `notify_on` is `channel_messages` → always woken.
- An agent on the channel whose `notify_on` is `mention` → woken only when named, by
  machine or display name (`src/router/parse.ts`; a name can be escaped with a backslash,
  backticks, or double quotes to write it without waking it).
- The **admin channel** (`#da-agents-admin`, resolved by name to an id reconcile
  stores) → the `admin` built-in. Membership of that channel is the whole of the
  admin permission, and three independent checks keep the admin's tools inside it:
  this resolver, the identity dispatch mints, and the mounted tenant's own refusal.
- A **DM** (Slack channel id starting with `D`) → the `onboarding` built-in; a DM is an
  implicit mention.

When nothing applies, the resolver returns an empty list and the gate stays silent.

A thread is a task's conversation. A message in a thread where a woken agent already has a
task open joins that task as its next message, and gets no 🛑, row or deadline of its own:
the opening message's 🛑 stops the task, and the task keeps its own deadline. Only an agent
with no task open there, or one that refuses the join, gets a new task.

The agent keeps one session, its message history and work in progress, per A2A
`contextId`, so which messages share a session is the gate's to decide, per agent. Each
agent's `context_scope` sets it: `agent` (one session across every channel), `channel` (one
per channel, shared by its threads; the default) or `thread` (one per thread, which a later
message in it always continues). Its long-term memory is shared by all of its sessions. A task records the `contextId` it started with (`agent_tasks.context_id`)
and every message joining it carries that one, so changing an agent's scope never moves an
open task. How a message finds a task to join is unaffected: that stays per thread.

At the other end, one message wakes at most **99 agents** (`MAX_WOKEN_AGENTS`). The
`ReactionWorkflow` stops each woken agent at its own deadline by spending a leg of its
budget loop per distinct expiry, besides the first leg, which ends at the delivery-retry
grace, and the last, which sees the fan-out drained; so the fan-out has to stay two below
that loop's 101-leg cap.
A channel wide enough to exceed it is clamped where the fan-out is decided: the first 99 by
name are woken, the rest are skipped, and the thread is told so.

---

## Data storage

Registry state lives in **D1** (`da-registry`, bound as `DB`), schema in `src/db/schema.ts`
and migrations in `migrations/` (drizzle-generated; `npm run db:generate`).

| Table               | Purpose                                                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slack_users`       | Slack user profiles and permission flags — `is_org_admin` is admin-channel membership, written by the lifecycle workflow and by reconcile                                                                                                   |
| `slack_channels`    | Channel ids and names seen by the gate                                                                                                                                                                                                      |
| `agents`            | The agent registry — kind (`local`/`remote`), tenant, endpoint, card signing pin, `notify_on`, `task_deadline_seconds` (per-agent reply budget, 1 hour by default), `context_scope` (how far its A2A context reaches, `channel` by default) |
| `agent_channels`    | Which agents are allowed on which channels                                                                                                                                                                                                  |
| `agent_tasks`       | Correlation rows tying an A2A task back to its Slack message                                                                                                                                                                                |
| `hitl_forms`        | Human-in-the-loop prompts: the form asked, its answers, each person's progress through a paged form, and its TTL                                                                                                                            |
| `workspace_configs` | The deployment's key/value config — team anchor, public URL, admin channel, agent domains, the admin's own name and avatar (`src/db/models/app-configs.ts`)                                                                                 |

Per-agent conversation history and memory are **not** in D1. A built-in's history lives
in each session's own SQLite storage, where core compacts it past a threshold into a
summary and keeps it searchable, and its memory in its identity's, shared by its
sessions.

---

## Deployment

```
Slack workspace
     │  POST /slack/events   (signature-verified, acked in <3s)
     ▼
Cloudflare Worker  (src/server.ts — stateless fetch handler)
     │  starts
     ▼
Workflow  (durable, retries per step)
     │  dispatchToAgent
     ├──────────────▶ admin / onboarding core tenant   (in-process, same JWT; replies to /a2a/notifications)
     └──────────────▶ remote agent over HTTPS           (signed JWT; replies to /a2a/notifications)
     │
     ▼
Slack Web API  (reply posted back)
```

Deploy with `npx wrangler deploy`. Local development is `npx wrangler dev`; `npm run check`
runs types, format, lint and typecheck, and `npm test` runs the vitest suite against
workerd. `npm run cf` inspects the deployed Worker through the
`cloudflare-inspect` skill; see `AGENTS.md`.
