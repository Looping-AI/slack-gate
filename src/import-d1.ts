import type { ContextScope } from "@dynamicagents/gates-core";
import type { AgentRow, NotifyOn } from "@dynamicagents/gates-core/agents";
import { GateRegistry as CoreGateRegistry } from "@dynamicagents/gates-core/worker";

/**
 * The one copy of the registry from D1, where this gate kept it before
 * gates-core, into the Durable Object that holds it now.
 *
 * For the one release that makes the move. The next exports core's own
 * `GateRegistry` from `src/server.ts` and drops this file with the database: the
 * class keeps its name, so the object keeps its storage.
 */

/** Set once the copy has landed, in the same transaction. */
const IMPORTED = "d1_imported";

/** An `agents` row, as D1 spells it. */
interface D1Agent {
  name: string;
  kind: AgentRow["kind"];
  display_name: string | null;
  icon_url: string | null;
  a2a_endpoint: string;
  tenant_id: string;
  card_signing_jku: string | null;
  card_signing_kid: string | null;
  enabled: number;
  notify_on: NotifyOn;
  task_deadline_seconds: number;
  context_scope: ContextScope;
}

interface D1Registry {
  agents: D1Agent[];
  channels: { agent_name: string; channel_id: string }[];
  configs: Map<string, string>;
}

/** Everything the copy needs, in one batch, so it is one moment of the database. */
async function readD1(db: D1Database): Promise<D1Registry> {
  const [agents, channels, configs] = await db.batch([
    db.prepare("SELECT * FROM agents"),
    db.prepare("SELECT agent_name, channel_id FROM agent_channels"),
    db.prepare("SELECT key, value FROM workspace_configs")
  ]);
  return {
    agents: agents.results as D1Agent[],
    channels: channels.results as D1Registry["channels"],
    configs: new Map(
      (configs.results as { key: string; value: string }[]).map(
        ({ key, value }) => [key, value]
      )
    )
  };
}

/**
 * Core's registry, filled from D1 the first time it starts, before it answers
 * anything. A copy that fails throws, which resets the object, so the next call
 * tries the whole of it again and no half of it is ever served.
 *
 * Tasks and prompts are left behind: only an open one is ever read again, and the
 * release goes out with none open. The names of Slack's people and channels are
 * the reconcile workflow's to refill.
 */
export class GateRegistry extends CoreGateRegistry {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    if (ctx.storage.kv.get(IMPORTED)) return;
    void ctx.blockConcurrencyWhile(async () => {
      try {
        const from = await readD1(env.DB);
        ctx.storage.transactionSync(() => {
          this.#copy(from);
          ctx.storage.kv.put(IMPORTED, true);
        });
        console.log("[import-d1] registry copied", {
          agents: from.agents.length,
          channels: from.channels.length
        });
      } catch (err) {
        // Logged here because the throw resets the object, and nothing after it runs.
        console.error("[import-d1] copy failed", { err: String(err) });
        throw err;
      }
    });
  }

  #copy({ agents, channels, configs }: D1Registry): void {
    for (const agent of agents) {
      const settings = {
        enabled: agent.enabled !== 0,
        notifyOn: agent.notify_on,
        taskDeadlineSeconds: agent.task_deadline_seconds,
        contextScope: agent.context_scope
      };
      if (agent.kind === "remote") {
        this.registerAgent({
          name: agent.name,
          kind: "remote",
          displayName: agent.display_name,
          iconUrl: agent.icon_url,
          a2aEndpoint: agent.a2a_endpoint,
          tenantId: agent.tenant_id,
          cardSigningJku: agent.card_signing_jku,
          cardSigningKid: agent.card_signing_kid,
          ...settings
        });
      }
      // A built-in's row is there already: core declares it before this runs. Its
      // name in D1 is the one the gate declares now, so it is not copied.
      this.updateAgent(agent.name, settings);
    }

    // What the admin named itself, and the avatar it made, were kept apart.
    this.updateAgent("admin", {
      displayName: configs.get("admin_display_name"),
      iconUrl: configs.get("admin_icon_url")
    });

    for (const { agent_name, channel_id } of channels) {
      this.attachAgentChannel(agent_name, channel_id);
    }

    const domains = configs.get("remote_agent_allowed_domains");
    if (domains !== undefined) {
      this.setConfigs({ remote_agent_allowed_domains: domains });
    }
  }
}
