/**
 * File rules from docs/coding-rules.md:
 * - TypeScript file names are lowercase kebab-case, with roles after a period (`gang.repository.ts`).
 * - Every TypeScript source file has a sibling spec (`x.ts` -> `x.spec.ts`, `x.tsx` -> `x.spec.tsx`).
 */

/** File names that cannot have a meaningful spec: entry points and tool configs. */
export const SPEC_EXEMPT_FILE_NAMES: readonly string[] = [
  "main.ts", // entry point (server, scripts): only starts the program
  "main.tsx", // entry point (web): only mounts the React tree
  "vite.config.ts",
  "vitest.config.ts",
  "eslint.config.ts",
];

/** Declaration files only describe types. */
const DECLARATION_SUFFIX = ".d.ts";

const NAME_SEGMENT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TYPESCRIPT_EXTENSION = /\.tsx?$/;
const SPEC_SUFFIX = /\.spec\.tsx?$/;

export type Rule = "file-name" | "missing-spec";

export interface Violation {
  readonly path: string;
  readonly rule: Rule;
  readonly message: string;
}

export function fileNameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function isTypeScriptFile(path: string): boolean {
  return TYPESCRIPT_EXTENSION.test(path);
}

export function hasValidFileName(path: string): boolean {
  const name = fileNameOf(path);
  const stem = name.endsWith(DECLARATION_SUFFIX)
    ? name.slice(0, -DECLARATION_SUFFIX.length)
    : name.replace(TYPESCRIPT_EXTENSION, "");
  return stem.split(".").every((segment) => NAME_SEGMENT.test(segment));
}

export function needsSpec(path: string): boolean {
  const name = fileNameOf(path);
  return (
    isTypeScriptFile(path) &&
    !SPEC_SUFFIX.test(name) &&
    !name.endsWith(DECLARATION_SUFFIX) &&
    !SPEC_EXEMPT_FILE_NAMES.includes(name)
  );
}

export function specPathFor(path: string): string {
  return path.replace(TYPESCRIPT_EXTENSION, (extension) => `.spec${extension}`);
}

/** Checks repository-relative paths (forward slashes). Non-TypeScript paths are ignored. */
export function checkFiles(paths: readonly string[]): Violation[] {
  const existing = new Set(paths);
  const violations: Violation[] = [];
  for (const path of paths.filter(isTypeScriptFile)) {
    if (!hasValidFileName(path)) {
      violations.push({
        path,
        rule: "file-name",
        message: "use lowercase kebab-case, with the role after a period (gang.repository.ts)",
      });
    }
    if (needsSpec(path) && !existing.has(specPathFor(path))) {
      violations.push({
        path,
        rule: "missing-spec",
        message: `add ${fileNameOf(specPathFor(path))} next to it`,
      });
    }
  }
  return violations;
}
