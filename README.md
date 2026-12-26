# slack-gate

> Looping AI's Slack gate, running at `slack.loopingai.org`: it receives Slack messages, routes them to the right AI agent over A2A, and loops the replies back.

This is Looping AI's own deployment, not a template. To build gates, leaders and agents of your own on the same framework, start at `npm create dynamicagents`. It is one [Cloudflare Worker](https://developers.cloudflare.com/workers/), named `slack-gate`, that installs [`@dynamicagents/gates-core`](https://github.com/dynamicagents/gates-core) with the Slack adapter from [`@dynamicagents/gates-adapters`](https://github.com/dynamicagents/gates-adapters), and hosts two built-in agents: one that administers the agent registry, and one that welcomes people over direct message.

See [ARCHITECTURE.md](ARCHITECTURE.md) for what this repository adds to those packages.

---

## Getting started

### Prerequisites

- A [Cloudflare account](https://dash.cloudflare.com/sign-up) (free tier works) with
  [AI Gateway credits](https://developers.cloudflare.com/ai-gateway/features/unified-billing/)
  loaded for the built-in agents' model
- Node.js >= 26
- A Slack workspace where you can install apps

> **The built-in agents' model is an AI Gateway catalog slug, not a Workers AI model.**
> `CHAT_MODEL` in [`src/config.ts`](src/config.ts) is `openai/gpt-6-luna`. With no OpenAI
> key stored on the gateway, AI Gateway serves it through
> [Unified Billing](https://developers.cloudflare.com/ai-gateway/features/unified-billing/)
> and deducts the account's prepaid credits; a paid Workers plan does nothing for it. So the
> `default` gateway must not have **Require provider credentials** switched on without a key
> stored for OpenAI, or every call is refused with `400` (error `2044`). **Authenticated
> Gateway** can stay on: calls through the `AI` binding are pre-authenticated within the
> account and need no gateway token.

### 1. Clone the repository

```bash
git clone https://github.com/Looping-AI/slack-gate.git
cd slack-gate
```

### 2. Install dependencies

```bash
npm install
```

### 3. Authenticate with Cloudflare

```bash
npx wrangler login
```

### 4. Create your Slack App

Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From scratch**.

Then configure:

- **Event Subscriptions** → Enable (you will set the URL after deploy)
- **Subscribe to bot events:** `app_mention`, `message.channels`, `message.groups`, `message.im`, `reaction_added`, `team_join`
- **Interactivity & Shortcuts** → Enable (its URL too comes after deploy)
- **OAuth & Permissions → Bot Token Scopes:** `app_mentions:read`, `channels:history`, `channels:read`, `chat:write`, `chat:write.customize`, `groups:history`, `groups:read`, `im:history`, `reactions:read`, `reactions:write`, `users:read`
- **Install App** → install to your workspace → copy the **Bot User OAuth Token**
- **Basic Information** → copy the **Signing Secret**

Then create the admin channel as a private channel and invite the bot. **Whoever can post there administers every agent.**

Set the gate's three variables, and the origin its built-in agents accept, in `wrangler.jsonc`:

| Variable           | What it is                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `PUBLIC_ORIGIN`    | The Worker's address: `https://` and the host of `routes`, with nothing after it             |
| `SLACK_TEAM_ID`    | The workspace's id: the `T…` in its address in a browser, after `app.slack.com/client/`      |
| `ADMIN_CHANNEL_ID` | The admin channel's id: Slack shows it in the channel's details, at the end of the About tab |
| `GATE_ORIGINS`     | The same value as `PUBLIC_ORIGIN`, or the built-in agents refuse every message               |

### 5. Set secrets

```bash
npx wrangler secret put SLACK_BOT_TOKEN
npx wrangler secret put SLACK_SIGNING_SECRET
```

Or, once your local `.env` holds the real values, push the whole file in one go:

```bash
npx wrangler deploy --secrets-file .env
```

For local development with `wrangler dev`, copy the example env file and fill in your Slack values:

```bash
cp .env.example .env
```

`wrangler dev` loads variables from `.env` locally. Keep this file uncommitted.

### 6. Generate gate identity key

```bash
npm run keygen -- --secret GATE_JWT_PRIVATE_KEY --kid gw-1
```

This prints a private JWK as a line for `.env`, which is where local dev reads it.
Deploy it with `wrangler deploy --secrets-file .env` or `wrangler secret put`.

The built-in agents (admin and onboarding) are
[`@dynamicagents/agents-core`](https://github.com/dynamicagents/agents-core) agents running in
this Worker, and they sign their own replies with a second key:

```bash
npm run keygen -- --secret A2A_SIGNING_KEY --kid builtin-1
```

Set it the same way. Keep the two keys
separate: one signs the gate's tokens, the other the built-ins' callbacks and
the links to the documents they write, so rotating it ends every such link.

Those documents live on Cloudflare Artifacts, in the namespace the `artifacts`
binding in `wrangler.jsonc` names, which is created on its first write. Under
`wrangler dev` and in the tests the binding is a local simulator, which needs
git 2.32 or later on the machine.

### 7. Deploy

```bash
npx wrangler deploy
```

### 8. Finish Slack configuration

In your Slack App settings, paste the two request URLs, on your `PUBLIC_ORIGIN`:

- **Event Subscriptions → Request URL:** `https://<your-host>/slack/events`
- **Interactivity & Shortcuts → Request URL:** `https://<your-host>/slack/interactivity`

Save the changes. Slack verifies the first one automatically.

Your gate is live. Mention the bot in a channel (`@your-bot`) or send it a DM.

---

## Run locally / Development

`npx wrangler dev` starts the local server on port 8787, but Slack cannot send events to `localhost`. You need a public tunnel.

Before starting, make sure your local env file exists and secrets of your Dev Slack App are added:

```bash
cp .env.example .env
```

Then create `.env.local`, which overrides `wrangler.jsonc` on your machine, with the tunnel's address and your development workspace:

```bash
PUBLIC_ORIGIN=https://your-tunnel.example.com
GATE_ORIGINS=https://your-tunnel.example.com
SLACK_TEAM_ID=T0123456789
ADMIN_CHANNEL_ID=C0123456789
```

Keep these four out of `.env`: `wrangler deploy --secrets-file .env` uploads everything in it, and your tunnel's address would reach production.

The registry still copies the old D1 database when it first starts, so give it one: `npm run db:migrate:local`, once.

### Option A — Built-in tunnel (quickest)

`wrangler dev` has a built-in tunnel: once the dev server is running, press **`t`** in the terminal. It starts a temporary `trycloudflare.com` URL and prints it.

```
[b] open a browser  [d] open devtools  [t] start tunnel  [c] clear console  [x] to exit

⬣ Sharing via Cloudflare Tunnel: https://video-spots-novels-supplemental.trycloudflare.com/
```

**Limitation:** the URL is random and changes every time you start a new tunnel session. Each time it changes you'll need to update `PUBLIC_ORIGIN` and `GATE_ORIGINS` in `.env.local`, and both request URLs in your Slack app settings. Fine for occasional testing; annoying for active development.

### Option B — Named tunnel with a fixed URL (recommended for longer dev)

You first need a domain managed by Cloudflare. Once you have one, create a named tunnel and give it a stable subdomain (e.g. `some-random-string.yourdomain.com`). Set the Slack URL once and never touch it again.

**One-time setup:**

```bash
npx wrangler tunnel create slack-gate-dev
npx wrangler tunnel route dns slack-gate-dev some-random-string.yourdomain.com
```

**Daily dev** (single command — tunnel starts alongside the dev server):

```bash
npx wrangler dev --tunnel --tunnel-name slack-gate-dev
```

> **Prerequisite:** your domain must be added to your Cloudflare account (free).

Use `https://some-random-string.yourdomain.com/slack/events` as your Slack Request URL. It stays valid across restarts.

---

## Building an agent for this gate

Scaffold one with **`npm create dynamicagents`**. Looping AI's own agents are in [Looping-AI/coding-agents](https://github.com/Looping-AI/coding-agents).

Either way, the agent gets the whole zero-trust A2A edge (gate-JWT verification, AgentCard signing, JSON-RPC routing, the push-notification callback) from [`@dynamicagents/agents-core`](https://github.com/dynamicagents/agents-core), so what you write is its identity, its capabilities and its config.

Register it with this gate using its **endpoint** and its **tenant id** — several agents share one endpoint and are told apart by the tenant claim in the token this gate mints. The contract the two sides share is [`@dynamicagents/g2a-protocol`](https://github.com/dynamicagents/g2a-protocol).

---

## One Worker, one Slack workspace

A deployed instance of this gate serves **one Slack workspace for good**: the one `SLACK_TEAM_ID` names. An event from another workspace is refused, and a bot token of another saves no names.

This is intentional. Every channel id and user id the gate stores belongs to that workspace, so pointing the same Worker at another would silently corrupt all of it.

### Migrating to a new Slack workspace

There is no in-place migration path. The only safe approach is:

1. **Export your current config** — ask the admin agent to list every agent and its configuration (channels, endpoints, tenant ids, approved domains).
2. **Deploy a brand-new Worker** for the new workspace (`npx wrangler deploy` on a fresh clone, with new secrets).
3. **Re-create your configuration** on the new Worker — paste the exported config into the admin agent in the new Slack workspace and let it recreate the entries.
4. **Delete the old Worker** if no longer needed. Its secrets and Durable Objects, the registry among them, go with it.

---

## Working on it

Changes land on `main` through pull requests:

1. Create a branch and make the change.
2. Run `npm run check`, which is what the pre-commit hook and CI run.
3. Open the pull request ready for review. The `pull-requests` skill in `.agents/skills/`
   covers its one Copilot review and how to answer it.

Report a vulnerability as [SECURITY.md](SECURITY.md) describes. Anything else is an
[issue](https://github.com/Looping-AI/slack-gate/issues).

---

## License

[Apache-2.0](LICENSE)

---

## Continuous deployment

Every merge to `main` deploys automatically:

1. The test workflow runs the full check suite.
2. On a green run, and only if that commit is still `main`'s tip, the deploy
   workflow applies pending D1 migrations (`npm run db:migrate`) and publishes
   the Worker (`npx wrangler deploy`) — the same two commands an operator
   would run by hand. An older commit whose run finished late stands aside
   rather than roll production back.
3. A smoke check polls `/.well-known/jwks.json` until the Worker answers 200.
   It shows the domain still serves; it cannot tell the new version from the
   old.

Required one-time configuration:

- A GitHub environment named `deployment` holding two secrets:
  `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The token needs Account ›
  Workers Scripts › Edit, Account › D1 › Edit for the migrations, and Zone ›
  Workers Routes › Edit on the custom domain's zone, which every deploy
  re-asserts. Bound resources such as Workers AI need no scope of
  their own to deploy against.
- The Worker runtime secrets (`SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET`,
  `GATE_JWT_PRIVATE_KEY`, `A2A_SIGNING_KEY`) are deliberately not stored in
  GitHub. Set them
  once with `npx wrangler secret put`; they persist on the Worker across
  deploys.

Note: configure the environment secrets before the deploy workflow first
reaches `main`. The merge that lands it is itself the first deploy, and fails
on missing credentials without them.
