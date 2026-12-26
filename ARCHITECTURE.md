# Architecture

**slack-gate** is the entry point for all Slack traffic in an agent network. People write in
Slack; the gate decides which agents a message wakes, sends each an A2A task, and posts their
replies back. Agents never talk to Slack themselves, and Slack never reaches an agent directly.

The gate is two packages, installed in this Worker:

```text
Slack ─▶ @dynamicagents/gates-adapters/slack ─▶ @dynamicagents/gates-core ─▶ agents, over A2A
         events, interactivity, rendering        routing, dispatch, callbacks,
                                                 deadlines, prompts, the registry
```

How a message is routed, joined to an open task, dispatched, stopped or timed out is
[gates-core](https://github.com/dynamicagents/gates-core)'s, and how it is read from and written
to Slack is [gates-adapters](https://github.com/dynamicagents/gates-adapters)'. Their READMEs
describe both. A change to either is made there and released first. What is written here is what
this repository adds.

## What is this repository's own

| File                                 | What it holds                                                                          |
| ------------------------------------ | -------------------------------------------------------------------------------------- |
| [`src/server.ts`](src/server.ts)     | Installs the gate and exports every class Cloudflare resolves a `class_name` against   |
| [`src/config.ts`](src/config.ts)     | The gate's policy (deadlines, retention, context scope) and the built-in agents' model |
| [`src/builtins.ts`](src/builtins.ts) | Hands the built-in agents to gates-core                                                |
| [`src/agents/`](src/agents)          | The built-in agents: admin and onboarding                                              |
| `wrangler.jsonc`                     | The gate's address, Slack workspace and admin channel, and its bindings                |

## Routes

`gate.fetch` serves these, in this order:

| Method and path                                                    | Served by                                                                |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `GET /.well-known/jwks.json`                                       | gates-core: the public key remote agents verify the gate's tokens with   |
| `POST /a2a/notifications`                                          | gates-core: every agent's push callback, remote and built-in             |
| `GET /icons/{name}/{key}.{ext}`                                    | Here: agent avatars, from the `AvatarStore` Durable Object               |
| `/a/<kind>/<token>`                                                | Here: the documents the built-ins write, through agents-core             |
| `/agents/a2a`, `/agents/jwks.json`, `/.well-known/agent-card.json` | Here: the built-ins' A2A endpoint, their signing key and their stub card |
| `POST /slack/events`, `POST /slack/interactivity`                  | gates-adapters: the Slack app's two request URLs                         |

An hourly cron starts the adapter's `ReconcileWorkflow`, which saves the names of the workspace's
people and channels.

## The built-in agents

Two agents ship in this repository, built on
[`@dynamicagents/agents-core`](https://github.com/dynamicagents/agents-core) and the `think`
harness from [`@dynamicagents/agents-harnesses`](https://github.com/dynamicagents/agents-harnesses),
the same foundation a remote agent from `Looping-AI/coding-agents` stands on. Each is a core
**tenant** (`src/agents/<tenant>/`):

- a **task host** that owns its A2A tasks;
- an **identity** (core's step agent), one per instance key, which runs each task's job and holds
  what all of its conversations share: its Definition, its memory and the documents it writes;
- a **session** per A2A context, a facet of the identity, where the model runs. A message that
  reaches a busy session steers the run in progress.

| Tenant       | Instance key             | Scope                                                                                               |
| ------------ | ------------------------ | --------------------------------------------------------------------------------------------------- |
| `admin`      | `admin`                  | One. Manages the agent registry; anyone in the admin channel may use it.                            |
| `onboarding` | `onboarding:{dmChannel}` | One per direct-message channel. Points people to the right place, with the same tools for everyone. |

What is this repository's own is the soul (the Definition's default), the model and the tools. The
turn, `ask_user`, memory, cancellation, retries, compaction and delivery are agents-core's. Core
also offers a model the tools to edit its own Definition, and the built-ins withhold every one that
changes it (`src/agents/session.ts`), keeping `definition_read`.

gates-core reaches them **the way it reaches a remote agent**: the same signed token, the same
accept-first `SendMessage`, and a reply that comes back as a signed push to `/a2a/notifications`.
Only two things differ. The request is handed to the mounted endpoint in-process
(`src/agents/worker.ts`) instead of dialed, and the callback is verified against the built-ins' own
`A2A_SIGNING_KEY`.

**The admin channel is the permission.** Whoever can post in it administers every agent, so the
admin's tools check nobody. Three independent checks keep them inside that channel instead:
gates-core wakes and dispatches the admin only there; the mounted tenants take only an identity the
gate minted for a built-in, so a remote agent registered against this address cannot reach them; and
the admin's session refuses to hand its tools to any object but the admin's own.

A document a built-in writes is a repository in the `ARTIFACTS` namespace (Cloudflare Artifacts),
served from this Worker under `/a/<kind>/<token>`. The link's token is signed with `A2A_SIGNING_KEY`
and names what it opens, so the route reads nothing else.

## Storage

Everything the gate knows is in one Durable Object, gates-core's `GateRegistry` (bound as
`GATE_REGISTRY`): the agents and their channels, open tasks and prompts, the approved domains, and
the names of Slack's people and channels. Its alarm settles whatever falls due: a task past its
deadline, a prompt past its time, a 🛑 to take off.

The gate's address, its Slack workspace and its admin channel are not stored. They are variables in
`wrangler.jsonc`, so nothing at runtime can change them.

A built-in's history lives in each session's own storage, where core compacts it past a threshold
into a summary and keeps it searchable, and its memory in its identity's, shared by its sessions.
Avatars are in `AvatarStore`.

**The registry was in D1 until version 2.** `src/import-d1.ts` copies it into the Durable Object the
first time that starts. The next release removes the copy, the `DB` binding and `migrations/`.
