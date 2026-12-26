import { env } from "cloudflare:workers";
import { slackAdapter } from "@dynamicagents/gates-adapters/slack";
import { createGate } from "@dynamicagents/gates-core/worker";
import { builtins } from "@/builtins";
import { GATE_POLICY } from "@/config";

/**
 * The gate: gates-core, on Slack, with this Worker's own built-in agents.
 *
 * Installed at the top level because every Workflow and Durable Object loads this
 * module too, and core reads what is installed here from inside them.
 */
const gate = createGate<Env>({
  adapter: slackAdapter({ teamId: env.SLACK_TEAM_ID }),
  builtins,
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
  MessageWorkflow
} from "@dynamicagents/gates-core/worker";
export { ReconcileWorkflow } from "@dynamicagents/gates-adapters/slack";
export { GateRegistry } from "@/import-d1";

// The built-in agents. Per tenant: the task host that owns its A2A tasks, the
// identity that runs each task's job, and the session each A2A context runs in,
// which is exported under its own name though nothing binds it (see
// `src/agents/worker.ts`). Core's one-step workflow runs every tenant's tasks.
export { AdminHost } from "@/agents/admin/host";
export { AdminIdentity, AdminSession } from "@/agents/admin/agent";
export { OnboardingHost } from "@/agents/onboarding/host";
export {
  OnboardingIdentity,
  OnboardingSession
} from "@/agents/onboarding/agent";
export { OneStepWorkflow } from "@dynamicagents/agents-core/workflow";
export { AvatarStore } from "@/agents/avatar-store";

export default {
  fetch: gate.fetch,
  scheduled: gate.scheduled
} satisfies ExportedHandler<Env>;
