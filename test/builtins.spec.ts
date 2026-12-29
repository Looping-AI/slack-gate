import { env, exports } from "cloudflare:workers";
import {
  SCRIPTED_REPLY,
  eventually,
  modelOffers,
  stubSlack,
  useScriptedModels
} from "@dynamicagents/gates-builtins/slack/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The built-in agents, end to end: a signed Slack event to this Worker, through
 * the gate, to the agent, and its reply back out to Slack. Only the model is
 * scripted. What the agents do is gates-builtins' to test; here is that this
 * Worker installs, exports and binds what they need.
 */

let slack: ReturnType<typeof stubSlack>;

useScriptedModels();
beforeEach(() => {
  slack = stubSlack({ origin: env.PUBLIC_ORIGIN, teamId: env.SLACK_TEAM_ID });
});
afterEach(() => vi.unstubAllGlobals());

describe("the built-in agents", () => {
  it("answers in the admin channel as the admin, and in a DM as onboarding", async () => {
    await slack.say(env.ADMIN_CHANNEL_ID, "hello");
    await eventually(() => slack.posts.length === 1);
    expect(slack.posts[0]).toMatchObject({
      channel: env.ADMIN_CHANNEL_ID,
      text: SCRIPTED_REPLY
    });

    await slack.say("D0PERSON", "hey there");
    await eventually(() => slack.posts.length === 2);
    expect(slack.posts[1]).toMatchObject({
      channel: "D0PERSON",
      text: SCRIPTED_REPLY
    });

    expect(modelOffers().map((offer) => offer.agent)).toEqual([
      "admin",
      "onboarding"
    ]);
  });

  it("runs the admin's tools against the registry", async () => {
    await slack.say(env.ADMIN_CHANNEL_ID, "tool:agents_read");
    await eventually(() => slack.posts.length === 1);
    expect(slack.posts[0].text).toContain('"name":"onboarding"');
  });

  it("serves a document a built-in wrote at the link it was given", async () => {
    await slack.say(
      env.ADMIN_CHANNEL_ID,
      'tool:artifact_create {"title":"Plan","content":"the plan body"}'
    );
    await eventually(() => slack.posts.length === 1);
    const link = /https:\/\/gate\.test\/a\/document\/[\w.-]+/.exec(
      slack.posts[0].text
    )?.[0];
    expect(link).toBeDefined();
    const page = await exports.default.fetch(new Request(link!));
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("the plan body");
  });
});
