import type { DefinitionDefaults, Harness } from "@dynamicagents/agents-core";
import { thinkHarness } from "@dynamicagents/agents-harnesses/think";
import { StepAgent } from "@dynamicagents/agents-core/agent";
import type { ToolSet } from "ai";
import { BuiltinSession } from "../session";
import { ONBOARDING_SOUL } from "./soul";
import { buildOnboardingTools } from "./tools";

/**
 * Onboarding's conversation in one A2A context: the directory tools, on the
 * model every built-in shares.
 */
export class OnboardingSession extends BuiltinSession {
  protected readonly tenant = "onboarding";

  override getTools(): ToolSet {
    return { ...super.getTools(), ...buildOnboardingTools() };
  }
}

/**
 * The onboarding concierge: one per direct-message channel
 * (`{origin}#onboarding:{dmChannelId}`), which is one per person. The job, the
 * A2A task and the sessions are core's; this is its soul, a memory of the
 * person, and the session above.
 */
export class OnboardingIdentity extends StepAgent<Env> {
  protected readonly memory = true;
  protected readonly auth = "api";

  protected definitionDefaults(): DefinitionDefaults {
    return { soul: ONBOARDING_SOUL };
  }

  protected harness(): Harness {
    return thinkHarness(this, OnboardingSession);
  }
}
