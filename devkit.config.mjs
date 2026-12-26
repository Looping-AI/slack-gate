/**
 * What the devkit checkers read here, a section per checker.
 *
 * The checkers themselves are the `@dynamicagents/devkit` devDependency; its
 * README says what each one fails on and what every key below means. This file
 * holds only what is specific to this repository.
 */
export default {
  references: {
    scan: ["src", "test", "scripts"],

    // Every root file here that carries prose, the configuration and the
    // environment sample among them: both explain themselves in comments that
    // name modules in `src/`.
    loose: [
      "README.md",
      "AGENTS.md",
      "ARCHITECTURE.md",
      "wrangler.jsonc",
      ".env.example"
    ],

    /**
     * Paths that are deliberately not this repo's, with the reason.
     *
     * Add to this only for a path that genuinely lives elsewhere, never to
     * silence one that has gone stale: that one is the finding.
     */
    external: new Map([
      [
        "src/a2a/caller-scope.ts",
        "agents-core's, which owns the format `callerKeyOf` splits"
      ]
    ])
  }
};
