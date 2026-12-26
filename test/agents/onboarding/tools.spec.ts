import { describe, it, expect, afterEach, vi } from "vitest";
import { env } from "cloudflare:workers";
import {
  directoryAgents,
  directoryHealth,
  buildOnboardingTools
} from "@/agents/onboarding/tools";
import { registerAgent, updateAgent } from "@dynamicagents/gates-core/agents";

afterEach(() => vi.restoreAllMocks());

type AgentList = {
  agents: Array<{ name: string; kind: string; displayName: string | null }>;
};

describe("onboarding tools — directory_read agents", () => {
  it("shows every enabled agent to any caller", async () => {
    await registerAgent({
      name: "onb-mine-agent",
      kind: "remote",
      a2aEndpoint: "https://example.com/onb-mine",
      tenantId: "main",
      notifyOn: "mention"
    });
    await registerAgent({
      name: "onb-other-agent",
      kind: "remote",
      a2aEndpoint: "https://example.com/onb-other",
      tenantId: "main",
      notifyOn: "mention"
    });

    // A plain member (admins nothing) still sees the whole directory.
    const res = (await directoryAgents()) as AgentList;
    const names = res.agents.map((a) => a.name);

    // Built-in concierge/admin are always reachable.
    expect(names).toContain("admin");
    expect(names).toContain("onboarding");
    // Custom agent names are routing info, not secrets.
    expect(names).toContain("onb-mine-agent");
    expect(names).toContain("onb-other-agent");
    // A built-in nobody has named is shown under the name the gate declares.
    expect(res.agents.find((a) => a.name === "onboarding")?.displayName).toBe(
      "Onboarding Agent"
    );
  });

  it("hides disabled agents", async () => {
    await registerAgent({
      name: "onb-disabled-agent",
      kind: "remote",
      a2aEndpoint: "https://example.com/onb-disabled",
      tenantId: "main",
      notifyOn: "mention"
    });
    await updateAgent("onb-disabled-agent", { enabled: false });

    const res = (await directoryAgents()) as AgentList;
    expect(res.agents.map((a) => a.name)).not.toContain("onb-disabled-agent");
  });
});

describe("onboarding tools — directory_read health", () => {
  it("counts the enabled agents, built-ins included", async () => {
    expect(await directoryHealth()).toEqual({ enabledAgentCount: 2 });
    await registerAgent({
      name: "onb-counted-agent",
      kind: "remote",
      a2aEndpoint: "https://example.com/onb-counted",
      tenantId: "main",
      notifyOn: "mention"
    });
    expect(await directoryHealth()).toEqual({ enabledAgentCount: 3 });
    await updateAgent("onb-counted-agent", { enabled: false });
    expect(await directoryHealth()).toEqual({ enabledAgentCount: 2 });
  });
});

describe("onboarding tools — buildOnboardingTools", () => {
  it("exposes directory_read and trigger_reconcile tools", () => {
    expect(Object.keys(buildOnboardingTools())).toEqual([
      "directory_read",
      "trigger_reconcile"
    ]);
  });

  it("trigger_reconcile starts the workflow for anyone who can DM the concierge", async () => {
    vi.spyOn(env.RECONCILE_WORKFLOW, "create").mockResolvedValue({
      id: "wf-real"
    } as WorkflowInstance);
    const { trigger_reconcile } = buildOnboardingTools();
    const result = await (
      trigger_reconcile as unknown as { execute: () => Promise<unknown> }
    ).execute();
    expect(result).toMatchObject({ triggered: true, instanceId: "wf-real" });
  });
});
