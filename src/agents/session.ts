import type { ThinkModel, TurnConfig, TurnContext } from "@cloudflare/think";
import { ThinkSessionAgent } from "@dynamicagents/agents-harnesses/think";
import type { LanguageModel, ToolSet } from "ai";
import { COMPACT_AFTER_TOKENS, COMPACT_TAIL_TOKENS } from "@/config";
import type { BuiltinTenant } from "./identity";
import { agentModel, transientChatError, withChatReasoning } from "./model";

/**
 * The Definition tools a built-in withholds: every one that changes it.
 *
 * A built-in's soul is this gate's code, not its users'. Being in the admin
 * channel is permission to manage the registry, not to rewrite what the admin
 * is, and the admin reads text other agents wrote, their cards among it, which
 * a soul edit or an added skill would carry into every later conversation.
 * `definition_read` stays, so a built-in can say what it works by.
 *
 * Core exports none of these names, so they are spelled here, and
 * `test/workflows/message.spec.ts` asserts which `definition_*` tools a
 * built-in's model is offered: a tool core adds or renames shows up there.
 */
const WITHHELD_DEFINITION_TOOLS: ReadonlySet<string> = new Set([
  "definition_set_soul",
  "definition_add_skill",
  "definition_remove_skill",
  "definition_add_mcp",
  "definition_remove_mcp"
]);

/** `tools` without the ones {@link WITHHELD_DEFINITION_TOOLS} names. */
export function withoutDefinitionEdits(tools: ToolSet): ToolSet {
  return Object.fromEntries(
    Object.entries(tools).filter(
      ([name]) => !WITHHELD_DEFINITION_TOOLS.has(name)
    )
  );
}

/**
 * What every built-in's session shares: one A2A context's conversation, a
 * facet of the tenant's identity, on this gate's one chat model and its one
 * compaction policy. A tenant names itself and adds its tools.
 */
export abstract class BuiltinSession extends ThinkSessionAgent<Env> {
  /** Which built-in this is: what each AI Gateway call is tagged with. */
  protected abstract readonly tenant: BuiltinTenant;

  protected readonly compactAfterTokens = COMPACT_AFTER_TOKENS;
  protected readonly keepRecentTokens = COMPACT_TAIL_TOKENS;

  override getModel(): ThinkModel {
    return agentModel(this.env, this.name, {
      agent: this.tenant,
      taskId: this.turnTaskId(),
      phase: "turn"
    });
  }

  /** Compaction runs over a history every task shares, so it has no task. */
  protected override compactionModel(): LanguageModel {
    return agentModel(this.env, this.name, {
      agent: this.tenant,
      phase: "compaction"
    });
  }

  /**
   * The turn the think harness configures, at the chat model's reasoning
   * effort.
   */
  override async beforeTurn(ctx: TurnContext): Promise<TurnConfig | void> {
    return withChatReasoning(await super.beforeTurn(ctx));
  }

  /** A turn the platform cut is continued rather than failed. */
  override classifyChatError(error: unknown) {
    return transientChatError(error) ?? super.classifyChatError(error);
  }

  override getTools(): ToolSet {
    return withoutDefinitionEdits(super.getTools());
  }
}
