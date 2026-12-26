import { StepAgent } from "@dynamicagents/agents-core/agent";
import type { DefinitionDefaults, Harness } from "@dynamicagents/agents-core";
import { thinkHarness } from "@dynamicagents/agents-harnesses/think";
import { verifyAgent } from "@dynamicagents/gates-core/agents";
import type { ToolSet } from "ai";
import { avatarStoreFor } from "../avatar-store";
import { callerKeyOf, isAdminKey } from "../identity";
import { BuiltinSession } from "../session";
import { generateAvatar } from "./avatar";
import { ADMIN_SOUL } from "./soul";
import { buildAdminTools } from "./tools";

/**
 * Refuse to hand the admin's tools to any object but the admin's own.
 *
 * Dispatch mints one admin key, and the mounted tenant refuses any other
 * identity at the edge (`../worker.ts`). Core's task workflow resolves a task's
 * host and identity from the `callerKey` it persisted with the task
 * (`getAgentByName(ns, params.callerKey)`), never back through that edge, so
 * this checks the one thing an object is sure of: its own name. A turn's claim
 * about who it is for is not evidence, and a durable name is.
 *
 * Throwing fails the turn, which is the loud outcome: the task ends, the thread
 * is told, and no tool has run.
 */
export function assertAdminInstance(name: string): void {
  if (!isAdminKey(callerKeyOf(name))) {
    throw new Error(`AdminSession: not the admin instance: ${name}`);
  }
}

/**
 * The admin's conversation in one A2A context: the registry tools, on the
 * model every built-in shares.
 */
export class AdminSession extends BuiltinSession {
  protected readonly tenant = "admin";

  override getTools(): ToolSet {
    // The session's own name is its context's hash; its caller key is the
    // identity's name, which is the scope dispatch minted.
    assertAdminInstance(this.callerKey());
    return {
      ...super.getTools(),
      ...buildAdminTools({
        verifyEndpoint: verifyAgent,
        generateImage: (prompt) => generateAvatar(prompt),
        storeIcon: (img, name) =>
          avatarStoreFor(this.env).putIcon(img.data, img.contentType, name)
      })
    };
  }
}

/**
 * The admin agent (`{origin}#admin`), managing the agent registry from the admin
 * channel. One instance: dispatch mints that one key, and the mounted tenant
 * accepts no other.
 *
 * The job, the A2A task and the sessions are core's. What is this agent is its
 * soul, a memory its conversations share, and the session above.
 */
export class AdminIdentity extends StepAgent<Env> {
  protected readonly memory = true;
  protected readonly auth = "api";

  protected definitionDefaults(): DefinitionDefaults {
    return { soul: ADMIN_SOUL };
  }

  protected harness(): Harness {
    return thinkHarness(this, AdminSession);
  }
}
