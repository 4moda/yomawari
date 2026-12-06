// Dependency rules, checked by `yarn check:files` (depcruise apps packages).
// Which rule enforces what is listed in docs/coding-rules.md.

// Regex note: "[.]" matches a literal dot.

/** Files that run the program or configure a tool; nothing imports them and they have no spec. */
const ENTRY_AND_CONFIG = [
  "^apps/server/src/main[.]ts$",
  "^apps/web/src/main[.]tsx$",
  "^apps/web/vite[.]config[.]ts$",
  "^apps/web/vitest[.]setup[.]ts$",
  "^apps/web/playwright[.]config[.]ts$",
  "^apps/web/e2e/", // Playwright tests (*.e2e.ts): run by `yarn e2e`, no spec
];

/** @type {import("dependency-cruiser").IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-orphans",
      comment: "A module that nothing imports and that imports nothing is dead code.",
      severity: "error",
      from: { orphan: true, pathNot: ["[.]d[.]ts$", ...ENTRY_AND_CONFIG] },
      to: {},
    },
    {
      name: "source-reachable-from-spec",
      comment: "Every source module must be reached from at least one *.spec.ts(x).",
      severity: "error",
      from: { path: "[.]spec[.]tsx?$" },
      to: {
        path: "^(apps|packages)/[^/]+/src/",
        pathNot: ["[.]spec[.]tsx?$", "[.]d[.]ts$", ...ENTRY_AND_CONFIG],
        reachable: false,
      },
    },
    // Step 4 adds the layer rules here. Allowed directions (docs/coding-rules.md):
    //   server: http.handler -> api.routes -> presentation -> application -> domain;
    //   infrastructure -> application, domain.
    //   Only src/handler/http.handler.ts may import hono; api.routes.ts imports only presentation.
    //   domain/ imports only itself and shared-kernel/.
  ],
  required: [
    {
      name: "spec-imports-its-source",
      comment: "x.spec.ts must import x.ts from the same folder (x.spec.tsx imports x.tsx).",
      severity: "error",
      module: { path: "^(.+)[.]spec[.](tsx?)$" },
      to: { path: "^$1[.]$2$" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    // Count type-only imports too (a spec that only imports a port's types still reaches it).
    tsPreCompilationDeps: true,
    exclude: { path: ["/dist/", "/coverage/", "/playwright-report/", "/test-results/"] },
    // Resolve workspace packages through their "exports" field.
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "default"],
      extensions: [".ts", ".tsx", ".js"],
    },
  },
};
