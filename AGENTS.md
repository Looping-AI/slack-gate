# AGENTS.md — working in `slack-gate`

Looping AI's Slack gate, which `slack.loopingai.org` runs from `main`. Its Worker is named
`slack-gate`, like the repository. It is not a template: it installs the Dynamic Agents
framework, which is developed in [`dev-gates`](https://github.com/dynamicagents/dev-gates) and
[`dev-agents`](https://github.com/dynamicagents/dev-agents), not here.

## What it stands on

**The gate is not in this repository.** Routing, dispatch, callbacks, deadlines, prompts and the
registry are `@dynamicagents/gates-core`; everything Slack is `@dynamicagents/gates-adapters/slack`;
the built-in agents, admin and onboarding, are `@dynamicagents/gates-builtins/slack`. What is here is
the entry module that installs them and this deployment's configuration. `ARCHITECTURE.md` says
which file holds what. A change to how the gate or a built-in behaves is made in those packages and
released first: never patch around one here.

The built-ins run on `@dynamicagents/agents-core` and the `think` harness from
`@dynamicagents/agents-harnesses`. gates-core still **calls them exactly as it calls a remote
agent**, with the same token and the same push callback, only handed over in-process. So
`@dynamicagents/g2a-protocol` stays the one coupling on the wire.

Hosting them ties this repository to five release trains. Its `agents` version is bounded by the
peer ranges of gates-builtins, agents-core and the harnesses, and its `@cloudflare/think` version by
gates-builtins' and the harnesses', so a dependency round here follows theirs rather than running
ahead of it. All five packages come from the registry: a git ref is only ever temporary. Think's own packages,
`@cloudflare/think`, `@cloudflare/computer` and `just-bash`, are direct dependencies here, because
the packages leave them to the Worker that runs Think.

## Verifying

Verify with `npm run check`, not `npm test`: Vitest transpiles specs without
typechecking them, so a type error passes a green suite.

It fails on a comment that names a path this repository does not have
(`verify:references`, from `@dynamicagents/devkit`). Fix the comment; list the path in
`devkit.config.mjs` only when it really belongs to another repository.

## Skills

Skills live in `.agents/skills/`, and `.claude/skills/` holds a relative link to each,
which is where Claude Code looks. Both are committed, so a clone carries its skills, and
`skills-lock.json` records where each installed skill came from:

- **`pull-requests` and `cloudflare-inspect`** are authored in
  [`dynamicagents/dev-skills`](https://github.com/dynamicagents/dev-skills). Change one
  there, never here: the next update overwrites this copy.
- **The platform skills**, `agents-sdk`, `ai-sdk`, `cloudflare`, `durable-objects`,
  `workers-best-practices` and `wrangler`, come from Cloudflare's and Vercel's own
  repositories, the same set `dev-gates` installs.

**The Cloudflare skills are the reference for the platform: use them instead of recalling
it.** They retrieve current documentation rather than relying on training data, which for
Workers APIs and limits goes stale fast. Reach for them before answering from memory about
bindings, limits, compatibility dates, or Durable Object and Workflow rules. This file
should not grow a copy of what they already say.

A skill is installed for both agents, so the CLI writes it once into `.agents/skills/` and
links it from `.claude/skills/`. A dependency round runs the check and the update, with the
refreshed copies and `skills-lock.json` in its PR:

```bash
DISABLE_TELEMETRY=1 npx skills add <owner/repo> --skill <name> -a universal claude-code -y
DISABLE_TELEMETRY=1 npx skills check           # exits 1 when an installed skill has an update
DISABLE_TELEMETRY=1 npx skills update -p -y    # refresh the copies and skills-lock.json
```

## Commands

| Command               | Purpose                                                           |
| --------------------- | ----------------------------------------------------------------- |
| `npx wrangler dev`    | Local development                                                 |
| `npx wrangler deploy` | Deploy to Cloudflare                                              |
| `npm run types`       | Generate TypeScript types (runtime + Env)                         |
| `npm run check`       | Format, lint, typecheck, verify types and the paths comments name |
| `npm run keygen`      | Print a new Ed25519 signing key (devkit's `devkit-keygen`)        |

## Debugging production (`npm run cf`)

`npm run cf` is the
[`cloudflare-inspect`](.agents/skills/cloudflare-inspect/SKILL.md) skill's script,
installed from dev-skills like `pull-requests`. It reads the deployed Worker's logs,
traces, AI Gateway calls and Workflow instances with an account-scoped token from
`.cf.env` (gitignored; `npm run cf -- init` writes it empty), which it holds in
memory and redacts from everything it prints. The skill says which command answers
which question, and what an empty answer does and does not prove.

| Command                                             | Purpose                                                          |
| --------------------------------------------------- | ---------------------------------------------------------------- |
| `npm run cf -- init`                                | Write an empty `.cf.env` to paste the token and account id into  |
| `npm run cf -- verify`                              | Check the API token                                              |
| `npm run cf -- logs --worker slack-gate --since 1h` | The Worker's logs, as a digest                                   |
| `npm run cf -- logs --level error --grep <text>`    | Filtered by level and by a substring of the message              |
| `npm run cf -- wf`                                  | The workflows the account has deployed, this Worker's among them |
| `npm run cf -- wf <name> [taskId]`                  | A workflow's recent instances, or one task's steps               |
| `npm run cf -- ai [logId]`                          | AI Gateway calls, or one call's prompt and reply                 |
| `npm run cf -- ai --agent <name> --phase turn`      | Calls selected by what agents-core tags them with                |
| `npm run cf -- [METHOD] <path> [-q k=v] [-d @file]` | Raw passthrough (account-relative unless `/…`)                   |

`npm run cf -- help` lists every flag. A fix to the script goes to dev-skills, never
into `.agents/skills/`: the next `npx skills update` overwrites the installed copy.

## TypeScript Types

Follow Cloudflare's generated-types flow (https://developers.cloudflare.com/workers/languages/typescript/#generate-types):

- `wrangler types` generates `worker-configuration.d.ts` — **both** runtime globals (`DurableObjectState`, `Ai`, `Workflow`, …) and the `Env` interface — matched to our `compatibility_date`/`compatibility_flags`. This file is committed to git.
- Do **not** add or reference `@cloudflare/workers-types`. Runtime types come from `wrangler types`, not the npm package (which is only for shared libraries). `tsconfig` points at `worker-configuration.d.ts`, not the package.
- After changing bindings or compat settings in `wrangler.jsonc`, run `npm run types` and commit the regenerated `worker-configuration.d.ts`.
- `npm run check` (pre-commit + CI) runs `wrangler types --check` first and fails if the committed types are stale — so never hand-edit the generated file.

## Code Conventions

### `test/`

Specs here test what this repository adds. How the gate itself behaves is tested in the packages.

`test/setup.ts` runs for every spec: it empties the storage and the cached signing keys before each
case, so nothing has to be declared per file. `test/builtins.spec.ts` runs the built-ins end to end,
from a signed Slack event to the reply, on the scripted model of gates-builtins' test kit.

## Copilot reviews a pull request once

Opening a pull request ready for review gets it one Copilot review, requested
automatically, and that is the only one it gets. A push asks for nothing, and a
second review happens only when a person requests one by hand.

So **never wait for a second review**: once Copilot's review has landed, answer
it and hand over, because polling for another waits on something that will not
come. Never request one either, since every review is billed. The
`pull-requests` skill, in `.agents/skills/pull-requests/`, has how to tell a review
has landed and how to answer it.
