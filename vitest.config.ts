import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import path from "path";
// The realm-neutral slice: this file runs in Node, and the `/testing` barrel
// pulls in `cloudflare:test`, which fails at load here.
import { TEST_AGENT_PRIVATE_JWK } from "@dynamicagents/agents-core/testing/fixtures";

// Test defaults for required secrets. Real env vars (CI/shell) take precedence via ??=.
process.env.SLACK_BOT_TOKEN ??= "xoxb-test-token";
process.env.SLACK_SIGNING_SECRET ??= "test-signing-secret";
process.env.GATE_JWT_PRIVATE_KEY ??= JSON.stringify({
  crv: "Ed25519",
  d: "1xgbYpMkLQ7HSsmNt-fKKJq2UFstxDxuzpZ_30tl7bs",
  x: "HozhHMwqLW4u9YAyv3UBLj3tcQrLi9lUA335i3xdFE8",
  kty: "OKP",
  kid: "gw-test-1",
  alg: "EdDSA",
  use: "sig"
});

// The built-in tenants' signing key (core's `A2A_SIGNING_KEY`).
process.env.A2A_SIGNING_KEY ??= JSON.stringify(TEST_AGENT_PRIVATE_JWK);

// The gate the specs run: an address, workspace and admin channel of its own.
// Core's edge accepts a gate token only from `GATE_ORIGINS`.
const PUBLIC_ORIGIN = "https://gate.test";

// The old database's schema, for `test/import-d1.spec.ts` to copy a registry from.
const migrations = await readD1Migrations("./migrations");

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src")
    }
  },
  test: {
    setupFiles: ["./test/setup.ts"],
    // `test/import-d1.spec.ts` makes a copy fail, before it writes and halfway
    // through. Each resets the object, which the runtime reports as a rejection of
    // its own that no code can catch.
    onUnhandledError: (error) =>
      !(
        "durableObjectReset" in error &&
        /no such table: agent_channels|copy stopped halfway/.test(error.message)
      )
  },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      // The gate's own Worker plus its built-in agents on a scripted
      // model — Workers AI has no local mode. See test/worker.ts.
      main: "./test/worker.ts",
      remoteBindings: false,
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: migrations,
          PUBLIC_ORIGIN,
          GATE_ORIGINS: PUBLIC_ORIGIN,
          SLACK_TEAM_ID: "T0GATETEST",
          ADMIN_CHANNEL_ID: "C0ADMINTEST"
        },
        // The identity bindings, pointed at the scripted classes. The real
        // hosts reach them by these binding names, so nothing else changes.
        //
        // The two session bindings exist for tests only. A deployment binds
        // no session, since a facet's storage lives under its bound parent,
        // but the pool marks only bound classes as Durable Object classes, so
        // without them no session is created.
        //
        // The registry is core's own, because the one deployed first copies D1,
        // which the specs do not have. That one is bound apart, for its spec.
        durableObjects: {
          GATE_REGISTRY: { className: "CoreGateRegistry", useSQLite: true },
          IMPORTING_REGISTRY: { className: "GateRegistry", useSQLite: true },
          AdminIdentity: { className: "TestAdminIdentity", useSQLite: true },
          OnboardingIdentity: {
            className: "TestOnboardingIdentity",
            useSQLite: true
          },
          TEST_ADMIN_SESSION: {
            className: "TestAdminSession",
            useSQLite: true
          },
          TEST_ONBOARDING_SESSION: {
            className: "TestOnboardingSession",
            useSQLite: true
          }
        }
      }
    })
  ]
});
