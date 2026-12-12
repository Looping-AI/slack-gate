import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:workers";
import { getAgent, getAgentChannels } from "@/db/models/agents";
import { getAgentTaskByToken } from "@/db/models/agent-tasks";
import { createHitlForm, getHitlForm } from "@/db/models/hitl-forms";
import { applyPendingMigrations, useStorageReset } from "../../helpers/storage";
import { choiceForm } from "../../helpers/hitl";

// The schema 0026 left: an `agents` with no `context_scope`. Every test seeds
// onto that with raw SQL, since the models describe the schema after it, then
// runs 0027 and what follows over the rows.
useStorageReset({ through: "0026_rename_admin_default" });

/** PRAGMA table_info for one column of one table. */
async function columnInfo(
  table: string,
  column: string
): Promise<Record<string, unknown> | undefined> {
  const { results } = await env.DB.prepare(
    `PRAGMA table_info("${table}")`
  ).all<Record<string, unknown>>();
  return results.find((c) => c.name === column);
}

beforeEach(async () => {
  // A registered agent with a channel, an open task and a prompt parked on it:
  // a child in each table that 0027 has to move aside and put back.
  await env.DB.prepare(
    `INSERT INTO agents (name, kind, display_name, icon_url, enabled, notify_on, a2a_endpoint, tenant_id, card_signing_jku, card_signing_kid, task_deadline_seconds, created_at, updated_at)
     VALUES ('remoteagent', 'remote', 'Remote Agent', 'https://gate.test/icons/remoteagent/k.jpg', 0, 'channel_messages', 'https://agent.example.com/a2a', 'main', 'https://agent.example.com/jwks.json', 'kid-1', 900, 1700000000, 1700000001)`
  ).run();
  await env.DB.prepare(
    `INSERT INTO agent_channels (channel_id, agent_name) VALUES ('C1', 'remoteagent')`
  ).run();
  await env.DB.prepare(
    `INSERT INTO agent_tasks (token, task_id, agent_name, channel_id, message_ts, reply_thread_ts, event_id, started_by, status)
     VALUES ('tok-open', 'task-1', 'remoteagent', 'C1', '1700.1', NULL, 'Ev1', 'U1', 'awaiting-input')`
  ).run();
  await createHitlForm({
    requestId: "req-open",
    token: "tok-open",
    taskId: "task-1",
    contextId: "agent=remote%3Aremoteagent&channel=C1&thread=1700.1",
    agentName: "remoteagent",
    channelId: "C1",
    threadTs: "1700.1",
    request: choiceForm("req-open"),
    deadlineAt: 1700000600
  });
});

/**
 * 0027 rebuilds `agents` to add `context_scope` NOT NULL with no default, which
 * SQLite cannot do in place. What it has to get right is the value it invents
 * for the rows that predate the column, everything it copies, and the three
 * child tables it moves out of the way and back.
 */
describe("0027 — agents.context_scope", () => {
  it("backfills every existing row with channel, the built-ins included", async () => {
    await applyPendingMigrations();

    expect((await getAgent("remoteagent"))?.contextScope).toBe("channel");
    expect((await getAgent("admin"))?.contextScope).toBe("channel");
    expect((await getAgent("onboarding"))?.contextScope).toBe("channel");
  });

  it("copies every other column through unchanged", async () => {
    await applyPendingMigrations();

    expect(await getAgent("remoteagent")).toMatchObject({
      name: "remoteagent",
      kind: "remote",
      displayName: "Remote Agent",
      iconUrl: "https://gate.test/icons/remoteagent/k.jpg",
      enabled: false,
      notifyOn: "channel_messages",
      a2aEndpoint: "https://agent.example.com/a2a",
      tenantId: "main",
      cardSigningJku: "https://agent.example.com/jwks.json",
      cardSigningKid: "kid-1",
      taskDeadlineSeconds: 900,
      createdAt: 1700000000,
      updatedAt: 1700000001
    });
  });

  it("puts every child back on its agent", async () => {
    await applyPendingMigrations();

    expect(await getAgentChannels("remoteagent")).toEqual(["C1"]);
    expect(await getAgentTaskByToken("tok-open")).toMatchObject({
      agentName: "remoteagent",
      status: "awaiting-input"
    });
    expect((await getHitlForm("req-open"))?.token).toBe("tok-open");
  });

  it("leaves the column NOT NULL with no default", async () => {
    await applyPendingMigrations();

    // `dflt_value` null is the claim: `channel` is in the backfill and in
    // `DEFAULT_CONTEXT_SCOPE`, and nowhere in the table's DDL.
    expect(await columnInfo("agents", "context_scope")).toMatchObject({
      notnull: 1,
      dflt_value: null
    });
    await expect(
      env.DB.prepare(
        `INSERT INTO agents (name, kind, enabled, notify_on, a2a_endpoint, tenant_id, task_deadline_seconds)
         VALUES ('no-scope', 'remote', 1, 'mention', 'https://example.com/a2a', 'main', 3600)`
      ).run()
    ).rejects.toThrow(/NOT NULL/i);
  });

  it("keeps the rebuilt table's key and both CHECKs", async () => {
    await applyPendingMigrations();

    const insert = (name: string, tenant: string) =>
      env.DB.prepare(
        `INSERT INTO agents (name, kind, enabled, notify_on, a2a_endpoint, tenant_id, task_deadline_seconds, context_scope)
         VALUES (?, 'remote', 1, 'mention', 'https://example.com/a2a', ?, 3600, 'channel')`
      )
        .bind(name, tenant)
        .run();
    await expect(insert("remoteagent", "main")).rejects.toThrow(/UNIQUE/i);
    await expect(insert("Upper", "main")).rejects.toThrow(/CHECK/i);
    await expect(insert("empty-tenant", "")).rejects.toThrow(/CHECK/i);
  });
});
