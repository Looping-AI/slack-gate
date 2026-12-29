import type { GateOptions } from "@dynamicagents/gates-core";
import type { SlackBuiltinsConfig } from "@dynamicagents/gates-builtins/slack";

/**
 * The model each built-in agent runs on. It must support function calling.
 *
 * The id is an AI Gateway catalog slug, reached over the `AI` binding: the gateway
 * pays for it from the account's credit balance or a key stored on the gateway, so
 * no provider key lives in this Worker.
 *
 * `effort` is the deepest the model offers. At its default depth, the built-ins have
 * answered registry questions from the conversation instead of calling the tool that
 * would have checked.
 *
 * An `addToSoul` beside a `model` is text for the end of that agent's soul.
 */
export const BUILTINS = {
  admin: { model: { id: "openai/gpt-6-luna", effort: "max" } },
  onboarding: { model: { id: "openai/gpt-6-luna", effort: "max" } }
} satisfies SlackBuiltinsConfig;

/**
 * What this gate decides for gates-core's options, beside its address and admin
 * channel, which are variables of the Worker (`wrangler.jsonc`). Core holds no
 * default of its own, so each number is written here and nowhere else.
 */
export const GATE_POLICY = {
  /**
   * How long a human-in-the-loop prompt stays open before the gate expires it and
   * tells the agent. Long enough that an approval is never dropped over a weekend.
   */
  hitlTtlSeconds: 7 * 24 * 60 * 60,

  /**
   * How long an agent registered without a deadline has to finish one leg of a
   * task before the gate stops it and says so in the thread. The clock stops
   * while the task waits for a person, whose answer starts a new leg.
   */
  defaultTaskDeadlineSeconds: 60 * 60,

  /** Must exceed `hitlTtlSeconds`: a prompt still has to find its task's row. */
  taskRetentionSeconds: 30 * 24 * 60 * 60,

  /** One session per channel, shared by its threads. */
  defaultContextScope: "channel"
} as const satisfies Omit<GateOptions, "publicOrigin" | "adminChannelId">;
