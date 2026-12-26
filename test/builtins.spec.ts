import { env, exports } from "cloudflare:workers";
import { introspectWorkflow } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerHumanPrompt } from "@dynamicagents/gates-core/hitl";
import { registrySql } from "@dynamicagents/gates-core/testing";
import { ADMIN_SOUL } from "@/agents/admin/soul";
import { ONBOARDING_SOUL } from "@/agents/onboarding/soul";
import { builtins } from "@/builtins";
import {
  SCRIPTED_REPLY,
  clearModelOffers,
  eventually,
  modelOffers,
  stubOutbound
} from "./helpers/agents";
import { slackHeaders } from "./helpers/slack";

/**
 * The built-in agents, end to end: a signed Slack event to this Worker, through
 * the gate, to the agent, and its reply back out to Slack. Only the model is
 * scripted (`test/worker.ts`). The gate's own behaviour is gates-core's and
 * gates-adapters' to test; here is that this Worker puts the three together.
 */

/** A message posted to Slack. */
interface Post {
  channel: string;
  text: string;
  threadTs: string | null;
}

let posts: Post[] = [];

beforeEach(() => {
  posts = [];
  stubOutbound(env.PUBLIC_ORIGIN, (method, body) => {
    if (method === "chat.postMessage") {
      posts.push({
        channel: body.get("channel") ?? "",
        text: body.get("text") ?? "",
        threadTs: body.get("thread_ts")
      });
    }
    return {
      ok: true,
      ts: "1700.2",
      user_id: "UBOT",
      team_id: env.SLACK_TEAM_ID
    };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let seq = 0;

/** Post `text` in Slack, and return once the gate has handed it to its agents. */
async function say(channel: string, text: string): Promise<void> {
  const ts = `1701.${String(++seq).padStart(6, "0")}`;
  const direct = channel.startsWith("D");
  const body = JSON.stringify({
    type: "event_callback",
    event_id: `Ev${seq}`,
    team_id: env.SLACK_TEAM_ID,
    event: {
      type: direct ? "message" : "app_mention",
      ...(direct ? { channel_type: "im" } : {}),
      channel,
      user: "U1",
      text,
      ts,
      event_ts: ts
    }
  });
  const introspector = await introspectWorkflow(env.MESSAGE_WORKFLOW);
  try {
    const res = await exports.default.fetch(
      new Request(`${env.PUBLIC_ORIGIN}/slack/events`, {
        method: "POST",
        headers: await slackHeaders(body),
        body
      })
    );
    expect(res.status).toBe(200);
    await eventually(async () => (await introspector.get()).length > 0);
    const [instance] = await introspector.get();
    await instance.waitForStatus("complete");
  } finally {
    await introspector.dispose();
  }
}

describe("the built-in agents", () => {
  it("answers in the admin channel as the admin, and in a DM as onboarding", async () => {
    clearModelOffers();
    await say(env.ADMIN_CHANNEL_ID, "<@UBOT> hello");
    await eventually(() => posts.length === 1);
    expect(posts[0]).toMatchObject({
      channel: env.ADMIN_CHANNEL_ID,
      text: SCRIPTED_REPLY
    });

    await say("D0PERSON", "hey there");
    await eventually(() => posts.length === 2);
    expect(posts[1]).toMatchObject({
      channel: "D0PERSON",
      text: SCRIPTED_REPLY
    });

    for (const [tenant, soul] of [
      ["admin", ADMIN_SOUL],
      ["onboarding", ONBOARDING_SOUL]
    ] as const) {
      const offer = modelOffers().find((o) => o.tenant === tenant);
      expect(offer, tenant).toBeDefined();
      // The Definition's defaults are the system prompt.
      expect(offer!.system).toContain(soul);
      // Every `definition_*` tool core offers, less the ones that change it: a
      // tool core adds or renames lands here.
      expect(
        offer!.tools.filter((name) => name.startsWith("definition_")).sort()
      ).toEqual(["definition_read"]);
      expect(offer!.tools).toContain("artifact_create");
    }
  });

  it("runs the admin's tools against the registry", async () => {
    await say(env.ADMIN_CHANNEL_ID, "<@UBOT> tool:agents_read");
    await eventually(() => posts.length === 1);
    expect(posts[0].text).toContain('"name":"onboarding"');
  });

  it("runs onboarding's tools for whoever writes to it", async () => {
    await say("D0HEALTH", 'tool:directory_read {"operation":"health"}');
    await eventually(() => posts.length === 1);
    expect(posts[0]).toMatchObject({ channel: "D0HEALTH" });
    expect(posts[0].text).toContain('"enabledAgentCount":2');
  });

  it("serves a document a built-in wrote at the link it was given", async () => {
    await say(
      env.ADMIN_CHANNEL_ID,
      '<@UBOT> tool:artifact_create {"title":"Plan","content":"the plan body"}'
    );
    await eventually(() => posts.length === 1);
    const link = /https:\/\/gate\.test\/a\/document\/[\w.-]+/.exec(
      posts[0].text
    )?.[0];
    expect(link, posts[0].text).toBeDefined();

    // Through the Worker's own fetch, as anyone holding the link reaches it.
    const res = await fetch(link!, { headers: { accept: "text/markdown" } });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("the plan body");
  }, 30_000);

  it("carries on once a person has answered its question", async () => {
    await say(env.ADMIN_CHANNEL_ID, "<@UBOT> ask:Proceed?");
    let requestId: string | undefined;
    await eventually(async () => {
      const [form] = await registrySql<{ request_id: string }>(
        "SELECT request_id FROM da_hitl_forms WHERE prompt_message_id IS NOT NULL"
      );
      requestId = form?.request_id;
      return requestId !== undefined;
    });

    const outcome = await answerHumanPrompt(requestId!, {
      author: { id: "U_SOMEONE", displayName: "Someone" },
      answers: { q1: { optionIds: ["q1.o1"] } }
    });
    expect(outcome.kind).toBe("answered");
    await eventually(async () => {
      const [task] = await registrySql<{ status: string }>(
        "SELECT status FROM da_agent_tasks"
      );
      return task.status === "completed";
    });
  }, 30_000);

  it("tells the thread when a turn fails", async () => {
    await say(env.ADMIN_CHANNEL_ID, "<@UBOT> boom");
    // The step fails, core's workflow retries it once, then the task fails with
    // this Worker's own `copy.failed`.
    await eventually(() => posts.length === 1, 40_000);
    expect(posts[0].text).toContain("couldn't finish that request");
  }, 60_000);
});

describe("GateBuiltins", () => {
  it("has an onboarding for each DM, and none anywhere else", async () => {
    const identity = (tenant: string, channelId: string) =>
      builtins.identityFor(tenant, { channelId });
    expect(await identity("admin", env.ADMIN_CHANNEL_ID)).toMatchObject({
      key: "admin",
      kind: "local"
    });
    expect(await identity("onboarding", "D123")).toMatchObject({
      key: "onboarding:D123",
      kind: "local"
    });
    expect(await identity("onboarding", "C123")).toBeNull();
    expect(await identity("analytics", "C123")).toBeNull();
  });

  it("verifies callbacks against the built-ins' own key, and holds no private part", () => {
    const { jku, kid, jwk } = builtins.callbackKey(env, env.PUBLIC_ORIGIN);
    expect(jku).toBe(`${env.PUBLIC_ORIGIN}/agents/jwks.json`);
    expect(kid).toBe(jwk.kid);
    expect(jwk.d).toBeUndefined();
  });

  it("leaves every other path to the gate", async () => {
    expect(
      await builtins.routes(
        new Request(`${env.PUBLIC_ORIGIN}/slack/events`, { method: "POST" }),
        env
      )
    ).toBeNull();
  });
});
