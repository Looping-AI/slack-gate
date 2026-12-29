import { env } from "cloudflare:workers";
import { slackAdapter } from "@dynamicagents/gates-adapters/slack";
import { slackBuiltins } from "@dynamicagents/gates-builtins/slack";
import { createGate } from "@dynamicagents/gates-core/worker";
import { BUILTINS, GATE_POLICY } from "@/config";

/**
 * The gate: gates-core, on Slack, with the built-in agents of gates-builtins.
 *
 * Installed at the top level because every Workflow and Durable Object loads this
 * module too, and core reads what is installed here from inside them.
 */
const gate = createGate<Env>({
  adapter: slackAdapter({ teamId: env.SLACK_TEAM_ID }),
  builtins: slackBuiltins(BUILTINS),
  options: {
    publicOrigin: env.PUBLIC_ORIGIN,
    adminChannelId: env.ADMIN_CHANNEL_ID,
    ...GATE_POLICY
  }
});

// Cloudflare resolves every Workflow and Durable Object `class_name` in
// `wrangler.jsonc` from this module's exports.
export {
  CancelWorkflow,
  GateRegistry,
  MessageWorkflow
} from "@dynamicagents/gates-core/worker";
export { SyncNamesWorkflow } from "@dynamicagents/gates-adapters/slack";

// The built-in agents. Per tenant: the task host that owns its A2A tasks, the
// identity that runs each task's job, and the session each A2A context runs in,
// which is exported though nothing binds it, since it lives inside its identity.
// Core's one-step workflow runs every tenant's tasks.
export {
  AdminHost,
  AdminIdentity,
  AdminSession,
  AvatarStore,
  OnboardingHost,
  OnboardingIdentity,
  OnboardingSession
} from "@dynamicagents/gates-builtins/slack";
export { OneStepWorkflow } from "@dynamicagents/agents-core/workflow";

export default {
  fetch: gate.fetch,
  scheduled: gate.scheduled
} satisfies ExportedHandler<Env>;
