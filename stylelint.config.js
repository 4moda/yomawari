// Stylelint for the web SCSS. Run by `yarn lint:styles` (part of `yarn check`).

/** @type {import("stylelint").Config} */
export default {
  extends: ["stylelint-config-standard-scss"],
  // Build and test output (node_modules is ignored by default).
  ignoreFiles: ["**/dist/**", "**/coverage/**", "**/playwright-report/**", "**/test-results/**"],
  rules: {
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
      files: ["packages/web/src/presentation/styles/themes/**/*.scss"],
      rules: { "color-no-hex": null, "color-named": null, "function-disallowed-list": null },
    },
  ],
};
