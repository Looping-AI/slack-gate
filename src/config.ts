import type { Reconcile } from "@dynamicagents/agents-core/workflow";
import type { GateOptions } from "@dynamicagents/gates-core";

/**
 * The one chat model every in-repo agent runs on, and the reasoning budget that
 * belongs to that model. Must support function calling.
 *
 * The id is an AI Gateway catalog slug, not a Workers AI model: core's
 * `catalogModel` sends it over the same `AI` binding, and the gateway pays for
 * it from the account's credit balance or a key stored on the gateway, so no
 * provider key lives in this Worker. It replaced `@cf/zai-org/glm-5.3-flash`,
 * which Workers AI retired on 2026-11-20 and which failed every built-in turn
 * from then on.
 *
 * `reasoningEffort` is paired with its `id` rather than standing alone because it
 * is a property of that model, not a global preference. It does not travel with
 * the model: `catalogModel` takes no effort, so each built-in's `beforeTurn` puts
 * it on the turn as `providerOptions.openai` (`withChatReasoning` in
 * `src/agents/model.ts`), which the Responses API receives as `reasoning.effort`.
 * That key is OpenAI's, which is why `satisfies` holds the id to an `openai/*`
 * slug: another provider's slug would silently run at its default depth. Left to
 * the default depth, the built-ins have answered registry questions from the
 * conversation instead of calling the tool that would have checked — so this is
 * the deepest effort the model offers.
 *
 * Compaction runs on the same model but not at this effort: core summarizes
 * with `reasoning: "none"`, and outside `beforeTurn`.
 */
export const CHAT_MODEL = {
  // openai/gpt-6-luna — reasoning effort: none | low | medium | high | xhigh | max
  id: "openai/gpt-6-luna",
  reasoningEffort: "max"
} as const satisfies {
  id: `openai/${string}`;
  reasoningEffort: string;
};

/**
 * Workers AI text-to-image model for admin avatar generation. FLUX.2 [klein] 9B —
 * a first-party `@cf/` catalog model that returns a base64-encoded JPEG in `{ image }`,
 * which we decode to bytes before storing.
 */
export const AVATAR_IMAGE_MODEL_ID = "@cf/black-forest-labs/flux-2-klein-9b";

/** Cloudflare AI Gateway slug — "default" auto-provisions a gateway on first request. */
export const AI_GATEWAY_ID = "default";

/**
 * History token estimate past which a built-in agent compacts, and the recent
 * tail compaction keeps verbatim — core's `compactAfterTokens` and
 * `keepRecentTokens`. One policy for every built-in.
 *
 * **The two constants move together.** Compaction summarizes what lies before
 * the tail, so a threshold not comfortably above the tail leaves nothing to
 * summarize and every later turn pays for a wasted summarizer call. A tail of
 * roughly a third of the threshold keeps the middle worth compressing.
 *
 * The whole history is re-sent on every tool step, so this ceiling — not the
 * model's context window, which is far larger — is what per-turn latency and
 * cost scale with.
 */
export const COMPACT_AFTER_TOKENS = 12_000;
export const COMPACT_TAIL_TOKENS = 4_000;

/**
 * How a built-in's step bounds each wait for its next event — core's
 * `reconcile`, which ships no numbers because the cost of a late wake is the
 * consumer's to weigh. One policy for every built-in.
 *
 * A wait gives up after `afterMs` and pulls both writers over RPC; one that
 * finds nothing owed doubles the next, up to `maxMs`, and anything arriving
 * resets it to `afterMs`.
 *
 * **This is what an undelivered event now costs.** Workflows can accept a
 * `sendEvent` that never wakes the instance, and before core 0.17 the wait it
 * should have ended ran to a 365-day ceiling — so one lost event cost the task,
 * which is how a task went silent for good on 23 October. The cost is now a
 * delay of at most `maxMs`. The numbers match `Looping-AI/coding-agents`'s, taken
 * in the same train: long enough that a healthy task does not pay for pulls it
 * does not need, short enough that nobody waits out a working day on one.
 */
export const TASK_RECONCILE: Reconcile = {
  afterMs: 5 * 60_000,
  maxMs: 30 * 60_000
};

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
