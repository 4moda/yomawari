import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { checkFiles } from "./file-rules";

// Tracked and untracked files, minus anything .gitignore excludes (node_modules, dist, ...).
const output = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  {
    encoding: "utf8",
  },
);
const paths = output.split("\0").filter((path) => path !== "" && existsSync(path));

const violations = checkFiles(paths);
for (const { path, rule, message } of violations) {
  console.error(`${path}: [${rule}] ${message}`);
}

if (violations.length > 0) {
  console.error(`check:files found ${String(violations.length)} problem(s).`);
  process.exit(1);
}
console.log(`check:files: ${String(paths.length)} files OK.`);
