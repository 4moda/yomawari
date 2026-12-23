// Dependency rules, checked by `yarn check:files` (depcruise packages).
// Which rule enforces what is listed in docs/coding-rules.md.

// Regex note: "[.]" matches a literal dot.

/** Files that run the program or configure a tool; nothing imports them and they have no spec. */
const ENTRY_AND_CONFIG = [
  "^packages/server/src/main[.]ts$",
  "^packages/server/src/import-sde[.]ts$", // the SDE import command (sde:import)
  "^packages/web/src/main[.]tsx$",
  "^packages/web/src/entry[.]tsx$",
  "^packages/web/vite[.]config[.]ts$",
  "^packages/web/vitest[.]setup[.]ts$",
  "^packages/web/playwright[.]config[.]ts$",
  "^packages/web/e2e/", // Playwright tests (*.e2e.ts): run by `yarn e2e`, no spec
  "^packages/web/src/presentation/styles/global[.]scss$", // imported once by entry.tsx
];

/**
 * Plain JavaScript only (no npm packages, no Node built-ins): the common and web domains,
 * server DI, and the shared wire contracts.
 */
const PLAIN_JS = "^packages/(server/src/di|web/src/domain|shared/src)/";
const SHARED_DOMAIN = "^packages/shared/src/domain/";
const SHARED_CONTRACTS = "^packages/shared/src/contracts/";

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
        path: "^packages/[^/]+/src/",
        pathNot: ["[.]spec[.]tsx?$", "[.]d[.]ts$", ...ENTRY_AND_CONFIG],
        reachable: false,
      },
    },

    {
      name: "api-lambda-no-local-runtime",
      comment:
        "The Lambda entry and bootstrap cannot directly or transitively load desktop adapters.",
      severity: "error",
      from: { path: "^packages/server/src/aws-api-(entry|bootstrap)[.]ts$" },
      to: {
        path: [
          "^(node:)?sqlite$",
          "(^|/)node_modules/(ws|@hono/node-server)/",
          "^packages/server/src/(main[.]ts$|local-composition-root[.]ts$|composition/(local-feed|sqlite)[.]registry[.]ts$)",
          "^packages/server/src/handler/(local-http|realtime)[.]handler[.]ts$",
          "^packages/server/src/infrastructure/activity/(r2z2-state[.]repository|zkillboard-feed[.]client)[.]ts$",
          "^packages/server/src/infrastructure/activity/esi-(names|tickers)[.]client[.]ts$",
          "^packages/server/src/application/activity/run-killmail-feed[.]usecase[.]ts$",
        ].join("|"),
        reachable: true,
      },
    },

    // Layers (docs/architecture.md, docs/coding-rules.md). Dependencies point inward only:
    //   server: http.handler -> api.routes -> presentation -> application -> domain;
    //           infrastructure -> application, domain. shared-kernel/ is usable from every layer.
    //           Routes call controllers and may use shared API constants (paths) from packages/shared.
    //   web:    presentation, infrastructure -> application -> domain.
    // Entry points (main.ts, main.tsx) and composition-root.ts wire everything and are exempt.
    // Specs follow the layer rules of their folder, but may import test libraries (vitest).

    // --- server: packages/server/src/<layer>/<context>/ ---
    {
      name: "server-hono-only-in-http-handler",
      comment: "Only HTTP handler modules import Hono (main.ts starts the server).",
      severity: "error",
      from: {
        path: "^packages/server/src/",
        pathNot: [
          "^packages/server/src/handler/http[.]handler[.]ts$",
          "^packages/server/src/handler/aws-http-api[.]handler[.]ts$",
          "^packages/server/src/handler/local-http[.]handler[.]ts$",
          "^packages/server/src/main[.]ts$",
          "^packages/server/src/composition-root[.]ts$",
        ],
      },
      to: { path: "(^|/)node_modules/(hono|@hono/[^/]+)/" },
    },
    {
      name: "server-composition-root-hono-types-only",
      comment: "composition-root.ts may use Hono's types, but not its code.",
      severity: "error",
      from: { path: "^packages/server/src/composition-root[.]ts$" },
      to: { path: "(^|/)node_modules/(hono|@hono/[^/]+)/", dependencyTypesNot: ["type-only"] },
    },
    {
      name: "server-routes-only-presentation",
      comment:
        "*.routes.ts imports only controllers (presentation), shared wire contracts, and api.routes.ts.",
      severity: "error",
      from: { path: "^packages/server/src/handler/[^/]+[.]routes[.]ts$" },
      to: {
        pathNot: [
          "^packages/server/src/presentation/",
          SHARED_CONTRACTS,
          "^packages/server/src/handler/api[.]routes[.]ts$",
        ],
      },
    },
    {
      name: "server-handler-no-di-or-composition",
      comment: "handler/ knows nothing about the DI container or composition registries.",
      severity: "error",
      from: { path: "^packages/server/src/handler/" },
      to: { path: "^packages/server/src/(di|composition)/" },
    },
    {
      name: "server-composition-no-handler-or-root",
      comment:
        "composition/ registers dependencies on the DI container and does not import handler/ or composition-root.",
      severity: "error",
      from: { path: "^packages/server/src/composition/" },
      to: { path: "^packages/server/src/(handler/|(local-)?composition-root[.]ts$)" },
    },
    {
      name: "server-presentation-inward",
      comment: "presentation imports only presentation, application, domain, shared-kernel and di.",
      severity: "error",
      from: { path: "^packages/server/src/presentation/" },
      to: {
        path: "^packages/server/src/",
        pathNot: [
          "^packages/server/src/(di|presentation|application)/",
          "^packages/server/src/utils/logger[.]ts$",
        ],
      },
    },
    {
      name: "server-application-inward",
      comment:
        "application imports only application, domain, shared-kernel, di and the diagnostic logger.",
      severity: "error",
      from: { path: "^packages/server/src/application/" },
      to: {
        path: "^packages/server/src/",
        pathNot: [
          "^packages/server/src/(di|application)/",
          "^packages/server/src/utils/logger[.]ts$",
        ],
      },
    },
    {
      name: "server-infrastructure-inward",
      comment:
        "infrastructure imports only infrastructure, application, domain, shared-kernel and di.",
      severity: "error",
      from: { path: "^packages/server/src/infrastructure/" },
      to: {
        path: "^packages/server/src/",
        pathNot: [
          "^packages/server/src/(di|infrastructure|application)/",
          "^packages/server/src/utils/logger[.]ts$",
        ],
      },
    },
    {
      name: "domain-no-external-dependencies",
      comment: "The shared domain imports only its own source; colocated specs may use Vitest.",
      severity: "error",
      from: { path: SHARED_DOMAIN },
      to: { pathNot: [SHARED_DOMAIN, "(^|/)node_modules/vitest/"] },
    },
    {
      name: "domain-no-cross-context-internals",
      comment:
        "A domain context only imports itself and shared-kernel. Shared-kernel is standalone.",
      severity: "error",
      from: { path: SHARED_DOMAIN + "([^/]+)/" },
      to: { path: SHARED_DOMAIN, pathNot: SHARED_DOMAIN + "($1|shared-kernel)/" },
    },
    {
      name: "server-di-standalone",
      comment:
        "di imports only within packages/server/src/di/ (no contexts, shared-kernel, handler, composition root or packages/shared).",
      severity: "error",
      from: { path: "^packages/server/src/di/" },
      to: {
        path: "^packages/(server/src|shared)/",
        pathNot: "^packages/server/src/di/",
      },
    },
    {
      name: "server-handler-no-context-internals",
      comment: "handler/ does not import domain, application or infrastructure.",
      severity: "error",
      from: { path: "^packages/server/src/handler/" },
      to: {
        path: "^packages/(server/src/(application|infrastructure)|shared/src/domain)/",
        pathNot: SHARED_DOMAIN + "shared-kernel/",
      },
    },
    {
      name: "server-no-cross-context-internals",
      comment:
        "A context does not import another context's domain, application or infrastructure (except shared ESI defaults).",
      severity: "error",
      // $1 is the context of the importing file (composition/ has none, so it may import them all).
      from: {
        path: "^packages/server/src/(?:application|infrastructure|presentation)/([^/]+)/",
      },
      to: {
        path: "^packages/server/src/(application|infrastructure)/",
        pathNot: [
          "^packages/server/src/(application|infrastructure)/$1/",
          "^packages/server/src/infrastructure/esi/esi-defaults[.]client[.]ts$",
        ],
      },
    },
    {
      name: "server-no-cross-context-domain",
      comment: "A server context only imports its own domain and shared-kernel.",
      severity: "error",
      from: { path: "^packages/server/src/(?:application|infrastructure|presentation)/([^/]+)/" },
      to: {
        path: SHARED_DOMAIN,
        pathNot: SHARED_DOMAIN + "($1|shared-kernel)/",
      },
    },
    {
      name: "server-known-folders",
      comment:
        "A folder elsewhere in src/ (such as the old <context>/<layer>/) would escape the rules above.",
      severity: "error",
      from: {},
      to: {
        path: "^packages/server/src/[^/]+/",
        pathNot:
          "^packages/server/src/(application|infrastructure|presentation|handler|composition|di|utils)/",
      },
    },

    {
      name: "server-utils-standalone",
      comment:
        "The runtime diagnostic logger is a cross-cutting adapter; it depends on no app or domain code.",
      severity: "error",
      from: { path: "^packages/server/src/utils/" },
      to: {
        path: "^packages/(server/src|shared)/",
        pathNot: "^packages/server/src/utils/",
      },
    },

    // --- web: packages/web/src/<layer>/ ---
    {
      name: "web-domain-standalone",
      comment: "domain imports only domain.",
      severity: "error",
      from: { path: "^packages/web/src/domain/" },
      to: { path: "^packages/web/src/", pathNot: "^packages/web/src/domain/" },
    },
    {
      name: "web-application-inward",
      comment: "application imports only application and domain.",
      severity: "error",
      from: { path: "^packages/web/src/application/" },
      to: { path: "^packages/web/src/", pathNot: "^packages/web/src/(application|domain)/" },
    },
    {
      name: "web-infrastructure-inward",
      comment: "infrastructure imports only infrastructure, application and domain.",
      severity: "error",
      from: { path: "^packages/web/src/infrastructure/" },
      to: {
        path: "^packages/web/src/",
        pathNot: "^packages/web/src/(infrastructure|application|domain)/",
      },
    },
    {
      name: "web-presentation-inward",
      comment:
        "presentation imports only presentation, application, domain, the UI texts (locales) and images (assets).",
      severity: "error",
      from: { path: "^packages/web/src/presentation/" },
      to: {
        path: "^packages/web/src/",
        pathNot: "^packages/web/src/(presentation|application|domain|locales|assets)/",
      },
    },
    {
      name: "web-locales-only-data",
      comment: "locales holds only the texts and their type declaration; it imports no app code.",
      severity: "error",
      from: { path: "^packages/web/src/locales/" },
      to: { path: "^packages/web/src/", pathNot: "^packages/web/src/locales/" },
    },

    // --- web Atomic Design: a level imports only lower levels (pages may import anything) ---
    {
      name: "web-atoms-standalone",
      comment: "atoms import no other Atomic level.",
      severity: "error",
      from: { path: "^packages/web/src/presentation/atoms/" },
      to: { path: "^packages/web/src/presentation/(molecules|organisms|templates|pages)/" },
    },
    {
      name: "web-molecules-only-atoms",
      comment: "molecules import only atoms (and other molecules).",
      severity: "error",
      from: { path: "^packages/web/src/presentation/molecules/" },
      to: { path: "^packages/web/src/presentation/(organisms|templates|pages)/" },
    },
    {
      name: "web-organisms-only-below",
      comment: "organisms import only molecules and atoms (and other organisms).",
      severity: "error",
      from: { path: "^packages/web/src/presentation/organisms/" },
      to: { path: "^packages/web/src/presentation/(templates|pages)/" },
    },
    {
      name: "web-templates-no-pages",
      comment: "templates import only organisms and below (and other templates), never pages.",
      severity: "error",
      from: { path: "^packages/web/src/presentation/templates/" },
      to: { path: "^packages/web/src/presentation/pages/" },
    },
    {
      name: "web-hooks-providers-no-ui-levels",
      comment: "hooks and providers sit below the Atomic levels: they import no atoms … pages.",
      severity: "error",
      from: { path: "^packages/web/src/presentation/(hooks|providers)/" },
      to: { path: "^packages/web/src/presentation/(atoms|molecules|organisms|templates|pages)/" },
    },

    // --- domain purity and packages/shared ---
    // Plain JavaScript only (see PLAIN_JS). Specs are exempt, so they may use test libraries.
    {
      name: "plain-js-no-packages",
      comment: "domain, shared-kernel, di and packages/shared import no npm packages.",
      severity: "error",
      from: { path: PLAIN_JS, pathNot: "[.]spec[.]tsx?$" },
      to: { path: "(^|/)node_modules/" },
    },
    {
      name: "plain-js-no-node-builtins",
      comment:
        "domain, shared-kernel, di and packages/shared import no Node built-ins (fs, node:fs, ...).",
      severity: "error",
      from: { path: PLAIN_JS, pathNot: "[.]spec[.]tsx?$" },
      to: { dependencyTypes: ["core"] }, // "core" covers names with and without "node:"
    },
    {
      name: "application-no-node-builtins",
      comment: "application (server and web) imports no Node built-ins; infrastructure wraps them.",
      severity: "error",
      from: { path: "^packages/(server|web)/src/application/", pathNot: "[.]spec[.]tsx?$" },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "zod-only-in-infrastructure",
      comment: "External JSON is checked with zod in infrastructure only (docs/coding-rules.md).",
      severity: "error",
      from: { path: "^packages/", pathNot: "^packages/(server|web)/src/infrastructure/" },
      to: { path: "(^|/)node_modules/zod/" },
    },
    {
      name: "web-domain-no-wire-contracts",
      comment: "The web domain may use common domain rules but not wire contracts.",
      severity: "error",
      from: { path: "^packages/web/src/domain/" },
      to: { path: SHARED_CONTRACTS },
    },
    {
      name: "src-stays-in-its-app",
      comment:
        "Code in packages/<app>/src imports nothing else from packages/(server|web)/ (not the other app, not configs).",
      severity: "error",
      from: { path: "^packages/(server|web)/src/" },
      to: { path: "^packages/(server|web)/", pathNot: "^packages/$1/src/" },
    },
    {
      name: "shared-contracts-inward",
      comment: "Contracts may name the pure domain and other contracts, not outer adapters.",
      severity: "error",
      from: { path: SHARED_CONTRACTS },
      to: { pathNot: [SHARED_CONTRACTS, SHARED_DOMAIN, "(^|/)node_modules/vitest/"] },
    },
    {
      name: "shared-known-layers",
      comment: "Shared source lives in the domain or contracts, not in framework layers.",
      severity: "error",
      from: {},
      to: { path: "^packages/shared/src/", pathNot: [SHARED_DOMAIN, SHARED_CONTRACTS] },
    },
    {
      name: "shared-no-apps",
      comment: "packages/shared does not import from packages/server or packages/web.",
      severity: "error",
      from: { path: "^packages/shared/" },
      to: { path: "^packages/(server|web)/" },
    },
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
    // Build output of the workspaces only. A bare "/dist/" would also drop npm packages whose
    // entry is in dist/ (hono), and then the rules below could not see those imports.
    exclude: { path: "^packages/[^/]+/(dist|coverage|playwright-report|test-results)/" },
    // Resolve workspace packages through their "exports" field.
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "default"],
      extensions: [".ts", ".tsx", ".js"],
    },
  },
};
