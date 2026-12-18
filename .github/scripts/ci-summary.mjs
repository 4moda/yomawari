import { pathToFileURL } from "node:url";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const names = ["lint", "lint:styles", "lint:specs", "format:check", "typecheck", "check:files"];
const jobs = ["static", "unit-tests", "build", "api-tests", "e2e"];
const outcome = (value) =>
  ["success", "failure", "cancelled", "skipped"].includes(value) ? value : "not run";

// No test names, failure bodies, environment dumps or arbitrary PR text go into Markdown.
// Diagnostic file/line details stay in each tool's original log and structured test reports.
export function summarize(env, coverage, tests) {
  const job = jobs.includes(env.REPORT_JOB) ? env.REPORT_JOB : "unknown";
  const rows =
    job === "static"
      ? names.map((name, i) => `| ${name} | ${outcome(env[`REPORT_STATIC${i}`])} |`)
      : [`| ${job} | ${outcome(env.REPORT_CHECK)} |`];
  if (env.REPORT_INSTALL) rows.unshift(`| install | ${outcome(env.REPORT_INSTALL)} |`);
  const lines = [
    `## ${job}`,
    "",
    "| Check | Outcome |",
    "| --- | --- |",
    ...rows,
    "",
    "Outcomes reflect command exit status, not report availability. Missing or skipped reports are not a pass.",
    "Open this job's steps for diagnostic paths/line numbers. Download reports from this run's Artifacts section (14 days).",
    "",
  ];
  if (job === "unit-tests") {
    const counts = ["numTotalTests", "numPassedTests", "numFailedTests", "numPendingTests"];
    if (tests && counts.every((key) => Number.isSafeInteger(tests[key]) && tests[key] >= 0)) {
      lines.push(
        "### Tests",
        "",
        "| Total | Passed | Failed | Pending |",
        "| --- | --- | --- | --- |",
        `| ${counts.map((key) => tests[key]).join(" | ")} |`,
        "",
      );
    } else lines.push("Test counts unavailable; consult the JUnit report / test step.", "");
    lines.push(
      "### Coverage",
      "",
      "Source scope: packages/*/src (excluding specs and declarations). No coverage threshold is enforced.",
      "",
    );
    if (
      coverage?.total &&
      ["lines", "statements", "functions", "branches"].every(
        (key) =>
          Number.isFinite(coverage.total[key]?.pct) &&
          coverage.total[key].pct >= 0 &&
          coverage.total[key].pct <= 100,
      )
    ) {
      lines.push(
        "| Metric | Coverage |",
        "| --- | --- |",
        ...["lines", "statements", "functions", "branches"].map(
          (key) => `| ${key} | ${coverage.total[key].pct}% |`,
        ),
      );
      if (env.REPORT_CHECK !== "success")
        lines.push(
          "",
          "Partial/failed run: these figures are not evidence of a passing test suite.",
        );
    } else
      lines.push(
        "Coverage unavailable or incomplete. Inspect the test step; do not interpret this as zero coverage or success.",
      );
  }
  if (job === "api-tests")
    lines.push(
      "Bruno's original console report is in the check step. Request/response payloads are intentionally not uploaded.",
    );
  return `${lines.join("\n")}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let coverage;
  if (existsSync("coverage/coverage-summary.json")) {
    try {
      coverage = JSON.parse(readFileSync("coverage/coverage-summary.json", "utf8"));
    } catch {
      /* A partial report must not prevent the status summary. */
    }
  }
  let tests;
  try {
    tests = JSON.parse(readFileSync("test-results/unit-tests.json", "utf8"));
  } catch {
    /* Reports can be absent when startup or the test process fails. */
  }
  const markdown = summarize(process.env, coverage, tests);
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/ci-summary.md", markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
}
