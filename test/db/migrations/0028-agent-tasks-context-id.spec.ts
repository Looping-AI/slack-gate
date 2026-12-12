import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:workers";
import { getAgentTaskByToken } from "@/db/models/agent-tasks";
import { createHitlForm, getHitlForm } from "@/db/models/hitl-forms";
import { applyPendingMigrations, useStorageReset } from "../../helpers/storage";
import { choiceForm } from "../../helpers/hitl";

// The schema 0027 left: an `agent_tasks` with no `context_id`. Every test seeds
// rows onto that, as the gate wrote them before the column, then runs 0028 over
// them.
useStorageReset({ through: "0027_agents_context_scope" });

/** A pre-0028 task row: the column list the code before the migration wrote. */
async function insertLegacyTask(row: {
  token: string;
  agentName: string;
  channelId: string;
  messageTs: string;
  replyThreadTs: string | null;
}): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO agent_tasks (token, task_id, agent_name, channel_id, message_ts, reply_thread_ts, event_id, started_by, status, cancel_requested, last_error, received_message_ids, created_at, completed_at)
     VALUES (?, 'task-1', ?, ?, ?, ?, 'Ev1', 'U1', 'pending', 1, 'bad signature', 'm1,m2', 1700000000, 1700000099)`
  )
    .bind(
      row.token,
      row.agentName,
      row.channelId,
      row.messageTs,
      row.replyThreadTs
    )
    .run();
}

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
  // The built-ins are seeded by 0001. A remote agent beside them, as 0027's
  // table holds one.
  await env.DB.prepare(
    `INSERT INTO agents (name, kind, enabled, notify_on, a2a_endpoint, tenant_id, task_deadline_seconds, context_scope)
     VALUES ('remoteagent', 'remote', 1, 'mention', 'https://agent.example.com/a2a', 'main', 3600, 'channel')`
  ).run();
});

/**
 * 0028 rebuilds `agent_tasks` to add `context_id` NOT NULL with no default. The
 * value it backfills is not a stand-in: it is the `contextId` the gate sent each
 * task, which an agent compares a later message's against. So every expected
 * value below is the literal string the gate's old formula,
 * `agent=<key>&channel=<channel>&thread=<thread key>`, produced for that row,
 * typed out rather than computed, since the formula it reproduces is the one
 * that existed when the rows were written.
 */
describe("0028 — agent_tasks.context_id", () => {
  it("backfills a remote agent's task in a thread with that thread", async () => {
    await insertLegacyTask({
      token: "tok-threaded",
      agentName: "remoteagent",
      channelId: "C1",
      messageTs: "1700.2",
      replyThreadTs: "1700.1"
    });
    await applyPendingMigrations();

    expect((await getAgentTaskByToken("tok-threaded"))?.contextId).toBe(
      "agent=remote%3Aremoteagent&channel=C1&thread=1700.1"
    );
  });

  it("backfills a top-level message's task with the message's own ts", async () => {
    // A top-level message replies at channel level, so its row has no reply
    // thread; the thread key the gate used was the message's `ts`.
    await insertLegacyTask({
      token: "tok-top",
      agentName: "remoteagent",
      channelId: "C1",
      messageTs: "1700.3",
      replyThreadTs: null
    });
    await applyPendingMigrations();

    expect((await getAgentTaskByToken("tok-top"))?.contextId).toBe(
      "agent=remote%3Aremoteagent&channel=C1&thread=1700.3"
    );
  });

  it("backfills the built-ins with the keys the gate mints for them", async () => {
    // Not `local:<name>`: one admin, keyed `admin`, and an onboarding instance
    // per direct-message channel (`src/agents/identity.ts`).
    await insertLegacyTask({
      token: "tok-admin",
      agentName: "admin",
      channelId: "C_ADMIN",
      messageTs: "1700.4",
      replyThreadTs: null
    });
    await insertLegacyTask({
      token: "tok-onboarding",
      agentName: "onboarding",
      channelId: "D1",
      messageTs: "1700.6",
      replyThreadTs: "1700.5"
    });
    await applyPendingMigrations();

    expect((await getAgentTaskByToken("tok-admin"))?.contextId).toBe(
      "agent=admin&channel=C_ADMIN&thread=1700.4"
    );
    expect((await getAgentTaskByToken("tok-onboarding"))?.contextId).toBe(
      "agent=onboarding%3AD1&channel=D1&thread=1700.5"
    );
  });

  it("copies every other column through unchanged", async () => {
    await insertLegacyTask({
      token: "tok-full",
      agentName: "remoteagent",
      channelId: "C1",
      messageTs: "1700.1",
      replyThreadTs: null
    });
    await applyPendingMigrations();

    expect(await getAgentTaskByToken("tok-full")).toMatchObject({
      token: "tok-full",
      taskId: "task-1",
      agentName: "remoteagent",
      channelId: "C1",
      messageTs: "1700.1",
      replyThreadTs: null,
      eventId: "Ev1",
      startedBy: "U1",
      status: "pending",
      cancelRequested: 1,
      lastError: "bad signature",
      receivedMessageIds: "m1,m2",
      createdAt: 1700000000,
      completedAt: 1700000099
    });
  });

  it("leaves the prompt rows paired with those tasks alone", async () => {
    await insertLegacyTask({
      token: "tok-parked",
      agentName: "remoteagent",
      channelId: "C1",
      messageTs: "1700.1",
      replyThreadTs: null
    });
    await createHitlForm({
      requestId: "req-parked",
      token: "tok-parked",
      taskId: "task-1",
      contextId: "agent=remote%3Aremoteagent&channel=C1&thread=1700.1",
      agentName: "remoteagent",
      channelId: "C1",
      threadTs: null,
      request: choiceForm("req-parked"),
      deadlineAt: 1700000600
    });
    await applyPendingMigrations();

    // The prompt kept the contextId the agent echoed, and the task row now
    // records the same one, so a resume and a join name one context.
    const form = await getHitlForm("req-parked");
    expect(form?.token).toBe("tok-parked");
    expect((await getAgentTaskByToken("tok-parked"))?.contextId).toBe(
      form?.contextId
    );
  });

  it("leaves the column NOT NULL with no default", async () => {
    await applyPendingMigrations();

    expect(await columnInfo("agent_tasks", "context_id")).toMatchObject({
      notnull: 1,
      dflt_value: null
    });
    // What the Worker before this migration writes: refused, not defaulted.
    await expect(
      env.DB.prepare(
        `INSERT INTO agent_tasks (token, agent_name, channel_id, message_ts, event_id, started_by)
         VALUES ('tok-omitted', 'remoteagent', 'C1', '1700.1', 'Ev1', 'U1')`
      ).run()
    ).rejects.toThrow(/NOT NULL/i);
  });

  it("keeps the rebuilt table's key, indexes and foreign key", async () => {
    await insertLegacyTask({
      token: "tok-keys",
      agentName: "remoteagent",
      channelId: "C1",
      messageTs: "1700.1",
      replyThreadTs: null
    });
    await applyPendingMigrations();

    const insert = (token: string, agentName: string) =>
      env.DB.prepare(
        `INSERT INTO agent_tasks (token, agent_name, channel_id, message_ts, event_id, started_by, context_id)
         VALUES (?, ?, 'C1', '1700.1', 'Ev1', 'U1', 'ctx-1')`
      )
        .bind(token, agentName)
        .run();
    await expect(insert("tok-keys", "remoteagent")).rejects.toThrow(/UNIQUE/i);
    await expect(insert("tok-orphan", "nosuchagent")).rejects.toThrow(
      /FOREIGN KEY/i
    );

    const { results: indexes } = await env.DB.prepare(
      `PRAGMA index_list("agent_tasks")`
    ).all<{ name: string }>();
    expect(indexes.map((i) => i.name)).toEqual(
      expect.arrayContaining([
        "idx_agent_tasks_created_at",
        "idx_agent_tasks_channel_message_ts",
        "idx_agent_tasks_event_id"
      ])
    );
  });
});
