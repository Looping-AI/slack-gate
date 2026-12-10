import type { ToolSet } from "ai";
import { inertTurns } from "@/a2a/turn";

/**
 * The same tools, each returning its result with every `<turn` lookalike
 * escaped (see {@link inertTurns}) before a model reads it.
 *
 * The `<turn>` wrapper is what a built-in reads as who is speaking, and only the
 * gate may write one. The gate puts one on every turn and escapes lookalikes in
 * the body, but a tool result is text in the model's context too, and some of
 * what it carries was chosen outside the gate. A custom agent's display name is
 * the one that matters today: unless the admin overrides it, it is the `name`
 * on the agent's own card, and `sanitizeDisplayName` makes a name safe to
 * render in Slack, not to read as provenance.
 *
 * Applied to a whole tool set where it is built, rather than to the fields
 * known to be external, so a tool added later is covered without anyone having
 * to remember it.
 */
export function withInertTurns(tools: ToolSet): ToolSet {
  return Object.fromEntries(
    Object.entries(tools).map(([name, t]) => {
      const { execute } = t;
      if (!execute) return [name, t];
      const wrapped: typeof execute = (input, options) => {
        const output = execute(input, options);
        return isAsyncIterable(output)
          ? inertEach(output)
          : Promise.resolve(output).then(inertTurns);
      };
      return [name, { ...t, execute: wrapped }];
    })
  );
}

/** A streaming tool's preliminary and final outputs alike. */
async function* inertEach(output: AsyncIterable<unknown>) {
  for await (const chunk of output) yield inertTurns(chunk);
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    value !== null && typeof value === "object" && Symbol.asyncIterator in value
  );
}
