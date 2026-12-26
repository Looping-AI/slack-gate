import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { env } from "cloudflare:workers";
import {
  listAgents,
  listChannelsForAgents,
  type AgentRow
} from "@dynamicagents/gates-core/agents";
import { shownName } from "../identity";

/**
 * Onboarding concierge tools — a single consolidated, **read-only** `directory_read`
 * tool (no tool proliferation, matching the admin pattern). Operations:
 *   - `agents` — the agents a caller can reach, and the channels they live in
 *   - `health` — on-demand registry status
 *
 * The same for everyone: nothing here depends on who is asking, and there is no
 * deny. `directory_read` never writes, and `trigger_reconcile` only asks for a
 * sync the cron runs anyway.
 *
 * Logic is split from the AI-SDK wiring so it unit-tests without an LLM.
 */

type ToolResult = Record<string, unknown>;

function shapeAgent(a: AgentRow, channels: string[]): ToolResult {
  return {
    name: a.name,
    kind: a.kind,
    displayName: shownName(a),
    channels
  };
}

// ---------------------------------------------------------------------------
// Pure handlers (exported for tests).
// ---------------------------------------------------------------------------

/**
 * Every enabled agent — built-ins + custom — surfaced to any caller. Agent names
 * and the channels they live in are routing info, not secrets: a name mention
 * only routes in a channel the admin already allowed, so showing the directory
 * is what lets the concierge route members to the right place.
 */
export async function directoryAgents(): Promise<ToolResult> {
  const enabled = (await listAgents()).filter((a) => a.enabled);
  const channelsByAgent = await listChannelsForAgents(
    enabled.map((a) => a.name)
  );
  const byAgent = new Map<string, string[]>();
  for (const { agentName, channelId } of channelsByAgent) {
    const entry = byAgent.get(agentName);
    if (entry) entry.push(channelId);
    else byAgent.set(agentName, [channelId]);
  }
  return {
    agents: enabled.map((a) => shapeAgent(a, byAgent.get(a.name) ?? []))
  };
}

/** On-demand status, computed live from the registry. */
export async function directoryHealth(): Promise<ToolResult> {
  const enabled = (await listAgents()).filter((a) => a.enabled);
  return { enabledAgentCount: enabled.length };
}

// ---------------------------------------------------------------------------
// AI-SDK tool wiring — thin wrapper over the handlers above.
// ---------------------------------------------------------------------------

export type DirectoryReadArgs = {
  operation: "agents" | "health";
};

async function directoryRead(args: DirectoryReadArgs): Promise<ToolResult> {
  switch (args.operation) {
    case "agents":
      return directoryAgents();
    case "health":
      return directoryHealth();
  }
}

/**
 * Start a reconcile run. Open to anyone who can DM the concierge: the run is
 * idempotent, and the cron starts the same one regardless.
 */
export async function triggerReconcile(): Promise<ToolResult> {
  const instance = await env.RECONCILE_WORKFLOW.create({});
  return {
    triggered: true,
    instanceId: instance.id
  };
}

/** Build the onboarding concierge's tool set. */
export function buildOnboardingTools(): ToolSet {
  return {
    directory_read: tool({
      description:
        "Read-only directory lookups for routing and status. " +
        "operation=agents lists agents you can reach (and the channels they're in); " +
        "operation=health reports basic system status.",
      inputSchema: z.object({
        operation: z.enum(["agents", "health"])
      }),
      execute: (args) => directoryRead(args)
    }),
    trigger_reconcile: tool({
      description:
        "Trigger an asynchronous reconcile workflow run, which refreshes the names of the workspace's people and channels.",
      inputSchema: z.object({}),
      execute: () => triggerReconcile()
    })
  };
}
