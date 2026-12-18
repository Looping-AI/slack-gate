import { StepAgent } from "@dynamicagents/agents-core/agent";
import type { DefinitionDefaults, Harness } from "@dynamicagents/agents-core";
import { thinkHarness } from "@dynamicagents/agents-harnesses/think";
import type { ToolSet } from "ai";
import { verifyRemoteAgentEndpoint } from "@/a2a/card-verify";
import { InvalidEndpointError, originOf } from "@/a2a/endpoint";
import { signGateToken } from "@/auth/agent-outbound";
import {
  getAllowedRemoteAgentDomains,
  getPublicUrl
} from "@/db/models/app-configs";
import { avatarStoreFor } from "../avatar-store";
import { callerKeyOf, isAdminKey } from "../identity";
import { BuiltinSession } from "../session";
import { generateAvatar } from "./avatar";
import { ADMIN_SOUL } from "./soul";
import { buildAdminTools, type EndpointVerifier } from "./tools";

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
        verifyEndpoint: endpointVerifier(),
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

/**
 * The card verifier, bound to this gate's signing identity: reading a
 * tenant's card is an authenticated call, so it signs as the admin doing the
 * registering.
 *
 * It refuses an endpoint on this gate's own origin. The built-in tenants
 * live there, and an agent registered against them would be a way to put the
 * admin's tools in a channel that is not the admin channel.
 */
function endpointVerifier(): EndpointVerifier {
  return async (url, tenantId) => {
    const allowedDomains = await getAllowedRemoteAgentDomains();
    // The admin only runs in response to a Slack event, and the fetch isolate
    // records the public URL on the first one, so this is set by now.
    const issuer = await getPublicUrl();
    if (!issuer) {
      throw new Error(
        "Gate public URL has not been discovered yet. " +
          "Ensure the worker has received at least one Slack event " +
          "before registering remote agents."
      );
    }
    if (URL.canParse(url) && originOf(url) === originOf(issuer)) {
      throw new InvalidEndpointError(
        "that is this gate's own address — its built-in agents cannot be registered as custom agents"
      );
    }
    return verifyRemoteAgentEndpoint({
      url,
      tenantId,
      allowedDomains,
      authToken: (audience, tenant) =>
        signGateToken({
          audience,
          issuer,
          tenant,
          // Registration has no agent row yet, so the caller is the admin
          // doing the registering — under a key of its own, deliberately not
          // the admin's (`isAdminKey` rejects this one). The verifier already
          // refuses this gate's own origin, so a card-fetch token cannot
          // be aimed at our tenants; this is the second reason it cannot.
          identity: {
            key: "admin:registration",
            name: "admin",
            kind: "admin"
          }
        })
    });
  };
}
