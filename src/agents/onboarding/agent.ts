import type { DefinitionDefaults, Harness } from "@dynamicagents/agents-core";
import { thinkHarness } from "@dynamicagents/agents-harnesses/think";
import { StepAgent } from "@dynamicagents/agents-core/agent";
import type { ToolSet } from "ai";
import { turnAuthorId } from "@/a2a/turn";
import { buildUserAuthContext } from "@/auth";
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
    return {
      ...super.getTools(),
      ...buildOnboardingTools({
        // Read when a tool runs, which is inside the turn.
        caller: async () => {
          const author = this.turnAuthor();
          return author ? buildUserAuthContext(author) : null;
        }
      })
    };
  }

  /**
   * The person the running turn's run is for: the author of its newest input
   * that opens with the gate's `<turn>` wrapper.
   *
   * The newest such input, not the newest input: a question that expired is an
   * input of its own, and the gate did not write it. Only this run's inputs,
   * so a turn never acts for whoever an earlier run was for. A direct message
   * has one person, so every input folded into a run names the same one.
   */
  protected turnAuthor(): string | null {
    const runId = this.turnRunId();
    if (!runId) return null;
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const message = this.messages[i]!;
      if (message.role !== "user") continue;
      const stamp = (message.metadata as { turnMetadata?: { runId?: unknown } })
        ?.turnMetadata;
      if (stamp?.runId !== runId) continue;
      for (const part of message.parts) {
        if (part.type !== "text") continue;
        const author = turnAuthorId(part.text);
        if (author) return author;
      }
    }
    return null;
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
