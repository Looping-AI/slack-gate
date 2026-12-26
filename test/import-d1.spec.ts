import {
  applyD1Migrations,
  runInDurableObject,
  type D1Migration
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GateRegistry as CoreGateRegistry } from "@dynamicagents/gates-core/worker";
import type { GateRegistry } from "@/import-d1";

/**
 * The copy of the old D1 registry, on the class that ships
 * (`IMPORTING_REGISTRY`), read back through the registry's own methods.
 */
const testEnv = env as unknown as {
  TEST_MIGRATIONS: D1Migration[];
  IMPORTING_REGISTRY: DurableObjectNamespace<GateRegistry>;
};

const registry = () => testEnv.IMPORTING_REGISTRY.getByName("registry");

/** Start the object again, as a deploy does. */
async function restart(): Promise<void> {
  await runInDurableObject(registry(), (_object, state) => {
    state.abort("restart");
  }).catch(() => {});
}

/** As the last release left it: the migrations seed the two built-ins' rows. */
async function seed(): Promise<void> {
  const insertAgent = env.DB.prepare(
    `INSERT INTO agents (name, kind, display_name, icon_url, a2a_endpoint, tenant_id,
       card_signing_jku, card_signing_kid, enabled, notify_on, task_deadline_seconds,
       context_scope)
     VALUES (?, 'remote', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertConfig = env.DB.prepare(
    "INSERT INTO workspace_configs (key, value) VALUES (?, ?)"
  );
  await env.DB.batch([
    insertAgent.bind(
      "gate-dev",
      "Gate Dev",
      "https://gate.test/icons/gate-dev/0123456789abcdef.jpg",
      "https://agents.example.com/a2a",
      "gate-dev",
      "https://agents.example.com/.well-known/jwks.json",
      "agents-1",
      1,
      "channel_messages",
      10800,
      "thread"
    ),
    insertAgent.bind(
      "retired",
      null,
      null,
      "https://agents.example.com/a2a",
      "retired",
      "https://agents.example.com/.well-known/jwks.json",
      "agents-1",
      0,
      "mention",
      3600,
      "channel"
    ),
    env.DB.prepare(
      "UPDATE agents SET notify_on = 'channel_messages', task_deadline_seconds = 7200 WHERE name = 'admin'"
    ),
    env.DB.prepare(
      "INSERT INTO agent_channels (channel_id, agent_name) VALUES ('C1', 'gate-dev'), ('C2', 'gate-dev')"
    ),
    insertConfig.bind("remote_agent_allowed_domains", '["agents.example.com"]'),
    insertConfig.bind("admin_display_name", "Ops Bot"),
    insertConfig.bind(
      "admin_icon_url",
      "https://gate.test/icons/admin/fedcba9876543210.jpg"
    ),
    insertConfig.bind("public_url", "https://gate.test"),
    insertConfig.bind("admin_channel_id", "C0OLDADMIN")
  ]);
}

beforeEach(async () => {
  vi.restoreAllMocks();
  await applyD1Migrations(env.DB, testEnv.TEST_MIGRATIONS);
  await seed();
});

describe("the registry's copy of D1", () => {
  it("carries over every agent, with its pin, settings and channels", async () => {
    const agents = await registry().listAgents();
    expect(agents.map((a) => a.name).sort()).toEqual([
      "admin",
      "gate-dev",
      "onboarding",
      "retired"
    ]);
    expect(agents.find((a) => a.name === "gate-dev")).toMatchObject({
      kind: "remote",
      displayName: "Gate Dev",
      iconUrl: "https://gate.test/icons/gate-dev/0123456789abcdef.jpg",
      a2aEndpoint: "https://agents.example.com/a2a",
      tenantId: "gate-dev",
      cardSigningJku: "https://agents.example.com/.well-known/jwks.json",
      cardSigningKid: "agents-1",
      enabled: true,
      notifyOn: "channel_messages",
      taskDeadlineSeconds: 10800,
      contextScope: "thread"
    });
    expect(agents.find((a) => a.name === "retired")).toMatchObject({
      enabled: false,
      displayName: null
    });
    const channels = await registry().listChannelsForAgents(["gate-dev"]);
    expect(channels.map((c) => c.channelId).sort()).toEqual(["C1", "C2"]);
  });

  it("keeps the admin's settings, and the name and avatar it chose", async () => {
    expect(await registry().getAgent("admin")).toMatchObject({
      kind: "local",
      displayName: "Ops Bot",
      iconUrl: "https://gate.test/icons/admin/fedcba9876543210.jpg",
      notifyOn: "channel_messages",
      taskDeadlineSeconds: 7200
    });
    // Nobody named this one, so it shows what the gate declares.
    expect((await registry().getAgent("onboarding"))?.displayName).toBeNull();
  });

  it("keeps the approved domains, and leaves out what is a variable now", async () => {
    expect(await registry().getConfig("remote_agent_allowed_domains")).toBe(
      '["agents.example.com"]'
    );
    expect(await registry().getConfig("public_url")).toBeNull();
    expect(await registry().getConfig("admin_channel_id")).toBeNull();
  });

  it("copies once: a later start keeps what has changed since", async () => {
    await registry().updateAgent("gate-dev", { displayName: "Renamed" });
    await registry().unregisterAgent("retired");
    await restart();

    const agents = await registry().listAgents();
    expect(agents.map((a) => a.name)).not.toContain("retired");
    expect(agents.find((a) => a.name === "gate-dev")?.displayName).toBe(
      "Renamed"
    );
  });

  it("serves nothing while the copy fails, and copies the whole of it on the next try", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await env.DB.prepare("ALTER TABLE agent_channels RENAME TO away").run();
    await expect(registry().listAgents()).rejects.toThrow(/agent_channels/);
    expect(logged).toHaveBeenCalledWith("[import-d1] copy failed", {
      err: expect.stringContaining("agent_channels")
    });

    await env.DB.prepare("ALTER TABLE away RENAME TO agent_channels").run();
    expect(await registry().listAgents()).toHaveLength(4);
    expect(await registry().listChannelsForAgents(["gate-dev"])).toHaveLength(
      2
    );
  });

  it("keeps nothing of a copy that fails halfway, and starts the next one clean", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // Channels are copied after the agents, so by now every agent is written.
    const written: string[][] = [];
    vi.spyOn(
      CoreGateRegistry.prototype,
      "attachAgentChannel"
    ).mockImplementationOnce(function (this: CoreGateRegistry) {
      written.push(this.listAgents().map((a) => a.name));
      throw new Error("copy stopped halfway");
    });
    await expect(registry().listAgents()).rejects.toThrow(/stopped halfway/);
    expect(written).toEqual([expect.arrayContaining(["gate-dev", "retired"])]);

    // What the next copy finds when it starts: core's own rows, and no others.
    const found: string[][] = [];
    const register = CoreGateRegistry.prototype.registerAgent;
    vi.spyOn(
      CoreGateRegistry.prototype,
      "registerAgent"
    ).mockImplementationOnce(function (this: CoreGateRegistry, ...args) {
      found.push(this.listAgents().map((a) => a.name));
      return register.apply(this, args);
    });
    expect(await registry().listAgents()).toHaveLength(4);
    expect(found).toHaveLength(1);
    expect(found[0]!.sort()).toEqual(["admin", "onboarding"]);
    expect(await registry().listChannelsForAgents(["gate-dev"])).toHaveLength(
      2
    );
  });
});
