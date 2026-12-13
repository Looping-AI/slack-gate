import { DurableObject } from "cloudflare:workers";

/**
 * Core's former `Artifacts` Durable Object, empty until a migration deletes it.
 *
 * Its objects hold the transcripts core used to keep, and nothing reads them:
 * documents live on the `ARTIFACTS` Artifacts namespace. The class cannot be
 * deleted in the deploy that gives its binding's name, `ARTIFACTS`, to that
 * namespace (`wrangler.jsonc`, tag `v7`), so it is exported here, under the
 * name its storage is kept by, with no binding, so nothing reaches it. It set
 * no alarms, so it needs no handler.
 *
 * The migration that deletes the class deletes this file with it.
 */
export class Artifacts extends DurableObject<Env> {}
