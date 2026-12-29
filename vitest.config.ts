import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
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
const PUBLIC_ORIGIN = "https://gate.test";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src")
    }
  },
  test: {
    setupFiles: ["./test/setup.ts"]
  },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      remoteBindings: false,
      // Nothing binds a session, and the pool marks only bound classes as Durable
      // Objects unless it is told of the others.
      additionalExports: {
        AdminSession: "DurableObject",
        OnboardingSession: "DurableObject"
      },
      miniflare: {
        bindings: {
          PUBLIC_ORIGIN,
          SLACK_TEAM_ID: "T0GATETEST",
          ADMIN_CHANNEL_ID: "C0ADMINTEST"
        }
      }
    })
  ]
});
