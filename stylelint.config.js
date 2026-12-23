// Stylelint for the web SCSS. Run by `yarn lint:styles` (part of `yarn check`).

/** @type {import("stylelint").Config} */
export default {
  extends: ["stylelint-config-standard-scss"],
  // Build and test output (node_modules is ignored by default).
  ignoreFiles: ["**/dist/**", "**/coverage/**", "**/playwright-report/**", "**/test-results/**"],
  rules: {
    // Text sizes and weights only through the variables of styles/_sizes.scss.
    "declaration-property-value-allowed-list": {
      "font-size": ["/^var\\(--font-size-/", "inherit"],
      "font-weight": ["/^var\\(--font-weight-/", "normal", "inherit"],
    },
    // Colors only through var(--color-…); the values live in styles/themes/ (docs/coding-rules.md).
    "color-no-hex": true,
    "color-named": "never",
    "function-disallowed-list": [
      "/^rgba?$/",
      "/^hsla?$/",
      "hwb",
      "lab",
      "lch",
      "oklab",
      "oklch",
      "color",
      "color-mix",
    ],
  },
  overrides: [
    {
      // Its new look comes in a change of its own (#569); this goes away with it.
      files: ["packages/web/src/presentation/molecules/alert-stack.module.scss"],
      rules: { "declaration-property-value-allowed-list": null },
    },
    {
      files: ["packages/web/src/presentation/styles/themes/**/*.scss"],
      rules: { "color-no-hex": null, "color-named": null, "function-disallowed-list": null },
    },
  ],
};
