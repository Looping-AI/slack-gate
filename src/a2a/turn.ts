/**
 * The `<turn>` wrapper: who / where / when, inlined by the gate into the
 * text of every turn it sends, built-in and remote alike: a message, one that
 * joins a task, and an answer to a question.
 *
 * Nothing structured rides beside it. An agent built on
 * `@dynamicagents/agents-core` never sees A2A message metadata — only text
 * crosses into its runtime — so the wrapper is the one place a model reads who
 * is speaking to it.
 */

/**
 * Who authored a turn. Used to attribute "who said what" in multi-actor
 * channels (e.g. the admin channel) where a flat `role: "user"` is ambiguous.
 */
export interface TurnAuthor {
  /** Stable actor key — the raw Slack user id (e.g. `U123`). */
  id: string;
  /** Human-readable name, falling back to the raw user id. */
  label: string;
}

/**
 * Structured source of truth for a user turn's provenance. {@link renderTurn}
 * projects it into the dispatched text; adding a field means adding an
 * attribute, not changing the format.
 */
export interface TurnContext {
  /** WHO authored the turn. */
  author: TurnAuthor;
  /** WHERE — resolved channel name (e.g. `general`), or the channel id as a fallback. Never null. */
  channel: string;
  /** WHEN — the turn instant as ISO-8601 (see {@link slackTsToIso}). */
  at: string;
}

const ATTR_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;"
};

/** Escape a value for safe use inside a double-quoted XML attribute. */
function escAttr(value: string): string {
  return value.replace(/[&<>"]/g, (c) => ATTR_ESCAPES[c]);
}

/**
 * Neutralize any `<turn …>` / `</turn>` lookalike in text bound for a model's
 * context, so nothing outside the gate can inject a provenance wrapper there:
 * a turn's body (see {@link renderTurn}), and every string a gate tool returns
 * (see {@link inertTurns}).
 *
 * It **escapes** rather than deletes, and that is the security property, not a
 * matter of taste. Deleting a match closes the gap it leaves, so the text on
 * either side becomes adjacent and can spell a fresh tag the scan has already
 * passed: `<tu<turn>rn id="UBOSS">` loses its inner `<turn>` and reassembles
 * into a well-formed `<turn id="UBOSS">`. Escaping only ever expands, so no two
 * bytes of the body become neighbours, and the one sequence it introduces
 * (`&lt;`) contains no `<` of its own — the output therefore holds no lookalike
 * the input did not, and re-running this is a no-op.
 *
 * Only the opening `<` is rewritten; every other byte survives, so the body
 * still reads as the text the person typed, just inert. A lookalike is `<`, an
 * optional `/`, `turn`, and then something that cannot continue an XML name —
 * so `<turnip>` and `<turn-of-phrase>` name other elements and are left alone,
 * as is a bare `<`. Whitespace is tolerated around the slash, which XML would
 * not accept there at all, so that a reader looser than a parser cannot find a
 * wrapper this scan stepped over.
 *
 * The slash is spelled `(?:\/\s*)?` inside one leading `\s*`, rather than the
 * tidier-looking `\s*\/?\s*`, to keep the whitespace unambiguous: two
 * variable-length runs either side of an optional character give the engine a
 * fresh split to try for every position in a run, which is quadratic. That is
 * reachable from Slack — `"<" + " ".repeat(40_000)` is a sendable message, and
 * it matches nothing — so the tidier form burns ~1.5s of Worker CPU on it
 * against this one's ~0.2ms. Keep one run variable.
 */
export function escapeTurnLookalikes(text: string): string {
  return text.replace(/<(?=\s*(?:\/\s*)?turn(?![\w.:-]))/gi, "&lt;");
}

/**
 * A tool result with every `<turn` lookalike in it escaped, however deep: each
 * string, each key, through arrays and plain objects. Anything else (numbers,
 * booleans, null, a non-plain object) is returned as it is.
 *
 * A tool result reaches a model as text just as a turn does, and some of what
 * it carries was chosen outside the gate — a custom agent's display name comes
 * off the agent's own card, unless the admin overrides it. Escaping the whole
 * result rather than the fields known to be external keeps a field or tool
 * added later covered without anyone having to remember it, and costs nothing
 * on text that holds no lookalike, which is all legitimate text.
 *
 * Escaping is not one-to-one on keys: `<turn>` escapes to `&lt;turn>`, which
 * an object can already hold as a key of its own. Two keys that meet that way
 * would leave one entry silently overwriting the other, so the result is
 * refused instead. Only keys built from data outside the gate can meet; every
 * key a gate tool writes today is a field name in code. The message names no
 * key, since it reaches the model as the tool's error.
 */
export function inertTurns(value: unknown): unknown {
  if (typeof value === "string") return escapeTurnLookalikes(value);
  if (Array.isArray(value)) return value.map(inertTurns);
  if (isPlainObject(value)) {
    const entries = Object.entries(value).map(
      ([k, v]) => [escapeTurnLookalikes(k), inertTurns(v)] as const
    );
    if (new Set(entries.map(([k]) => k)).size !== entries.length) {
      throw new Error(
        "A tool result was refused: two of its keys read the same once escaped."
      );
    }
    return Object.fromEntries(entries);
  }
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Convert a Slack message ts (`"1719331800.123456"`) to an ISO-8601 instant. */
export function slackTsToIso(ts: string): string {
  return new Date(Math.round(parseFloat(ts) * 1000)).toISOString();
}

/**
 * Project a {@link TurnContext} into the authoritative `<turn>` wrapper.
 * Attributes are escaped, and so is any wrapper lookalike in the body — the
 * rendered text therefore carries exactly one `<turn>` element, the gate's.
 */
export function renderTurn(text: string, ctx: TurnContext): string {
  return (
    `<turn from="${escAttr(ctx.author.label)}"` +
    ` id="${escAttr(ctx.author.id)}"` +
    ` channel="${escAttr(ctx.channel)}"` +
    ` at="${escAttr(ctx.at)}">` +
    `${escapeTurnLookalikes(text)}</turn>`
  );
}

/**
 * The Slack user id of a turn's author, read back off a wrapper this
 * gate rendered — or null for text that does not open with one. Only the
 * leading wrapper counts, and {@link escapeTurnLookalikes} escapes every lookalike the
 * body could contribute, so the one this reads is the gate's own.
 */
export function turnAuthorId(text: string): string | null {
  const m = /^<turn\b[^>]*\sid="([^"]*)"/.exec(text);
  return m ? unescAttr(m[1]) : null;
}

const ATTR_UNESCAPES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"'
};

/** Inverse of {@link escAttr} — single-pass so an escaped `&amp;` round-trips. */
function unescAttr(value: string): string {
  return value.replace(
    /&(amp|lt|gt|quot);/g,
    (_, e: string) => ATTR_UNESCAPES[e]
  );
}

/** Build the {@link TurnContext} the gate wraps each outbound turn with. */
export function turnContextFromPayload(p: {
  user: { slackUserId: string; displayName: string | null };
  channelId: string;
  channelName: string | null;
  messageTs: string;
}): TurnContext {
  return {
    author: {
      id: p.user.slackUserId,
      label: p.user.displayName ?? p.user.slackUserId
    },
    channel: p.channelName ?? p.channelId,
    at: slackTsToIso(p.messageTs)
  };
}
