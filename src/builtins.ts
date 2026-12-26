import type { GateBuiltins } from "@dynamicagents/gates-core";
import { handleArtifactRoute } from "@dynamicagents/agents-core/artifacts";
import { avatarStoreFor, isIconPath } from "@/agents/avatar-store";
import {
  adminIdentity,
  BUILTIN_AGENTS,
  isDmChannel,
  onboardingIdentity
} from "@/agents/identity";
import {
  agentsWorker,
  builtinEndpoint,
  builtinJwksUrl,
  builtinPublicJwk,
  isAgentsRoute
} from "@/agents/worker";

/**
 * The gate's own agents, as gates-core hosts them: Agents Admin and the
 * onboarding concierge, both agents-core tenants of this Worker
 * (`src/agents/worker.ts`). Core calls them as it calls a remote agent, with the
 * same token and the same push callback, only handed over in-process.
 */
export const builtins: GateBuiltins<Env> = {
  agents: BUILTIN_AGENTS,

  /**
   * One admin, and one onboarding per direct-message channel. Core has already
   * confined the admin to the admin channel by the time it asks.
   */
  async identityFor(tenant, { channelId }) {
    if (tenant === "admin") return adminIdentity();
    if (tenant === "onboarding" && isDmChannel(channelId)) {
      return onboardingIdentity(channelId);
    }
    return null;
  },

  endpoint: builtinEndpoint,

  transport: (env) => (input, init) =>
    agentsWorker(new Request(input, init), env),

  callbackKey(env, origin) {
    const jwk = builtinPublicJwk(env);
    return { jku: builtinJwksUrl(origin), kid: jwk.kid, jwk };
  },

  async routes(request, env) {
    const url = new URL(request.url);

    // Agent avatars, which only their Durable Object can read.
    if (request.method === "GET" && isIconPath(url.pathname)) {
      return avatarStoreFor(env).fetch(request);
    }

    // The built-ins' documents, under `/a/<kind>/<token>`: a signed link names
    // what it opens, so agents-core verifies it and reads the `ARTIFACTS`
    // namespace with no lookup. Null for any other path.
    const artifact = await handleArtifactRoute(request, env);
    if (artifact) return artifact;

    return isAgentsRoute(url) ? agentsWorker(request, env) : null;
  }
};
