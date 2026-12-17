import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import i18next from "eslint-plugin-i18next";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

// A color value written in TSX: a hex value or a CSS color function such as rgb() or oklch().
// Named colors (red, ...) are not matched; there are too many to list readably.
const COLOR_VALUE =
  "/^(#[0-9a-fA-F]{3,8}$|(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\\()/";
const COLOR_MESSAGE =
  "Do not write color values in TSX. Use var(--color-…) or a CSS class; the values live in styles/themes/.";

export default defineConfig(
  {
    ignores: [
      "**/node_modules/",
      "**/dist/",
      "**/coverage/",
      "**/playwright-report/",
      "**/test-results/",
    ],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      // Each file is type-checked with the nearest tsconfig.json.
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: ["packages/web/**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // The rules of hooks and the effect dependencies (and the React Compiler checks).
    files: ["packages/web/src/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    // Web presentation (docs/coding-rules.md): UI text comes from locales/, so no hard-coded text
    // between JSX tags; colors come from the theme, so no color values in color attributes or style.
    files: ["packages/web/src/presentation/**/*.tsx"],
    ignores: ["**/*.spec.tsx"],
    plugins: { i18next },
    rules: {
      "i18next/no-literal-string": ["error", { mode: "jsx-text-only" }],
      "no-restricted-syntax": [
        "error",
        {
          selector: `JSXAttribute[name.name=/^(fill|stroke|color|stopColor|floodColor|lightingColor)$/] Literal[value=${COLOR_VALUE}]`,
          message: COLOR_MESSAGE,
        },
        {
          selector: `JSXAttribute[name.name="style"] Literal[value=${COLOR_VALUE}]`,
          message: COLOR_MESSAGE,
        },
      ],
    },
  },
  {
    // Plain JavaScript config files are not part of any tsconfig.
    files: ["**/*.{js,cjs,mjs}"],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
