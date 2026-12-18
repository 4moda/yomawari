import { test } from "node:test";
import assert from "node:assert/strict";
import { summarize } from "./ci-summary.mjs";

test("failure, skipped and missing static checks remain distinct", () => {
  const summary = summarize({
    REPORT_JOB: "static",
    REPORT_STATIC0: "failure",
    REPORT_STATIC1: "skipped",
    REPORT_STATIC2: "success",
  });
  assert.match(summary, /lint \| failure/);
  assert.match(summary, /lint:styles \| skipped/);
  assert.match(summary, /lint:specs \| success/);
  assert.match(summary, /typecheck \| not run/);
});
test("absent or malformed coverage is not a success or zero", () => {
  for (const coverage of [undefined, {}, { total: { lines: { pct: "100" } } }]) {
    assert.match(
      summarize({ REPORT_JOB: "unit-tests", REPORT_CHECK: "failure" }, coverage),
      /Coverage unavailable/,
    );
  }
});
test("failed run labels valid coverage partial", () => {
  const total = Object.fromEntries(
    ["lines", "statements", "functions", "branches"].map((key) => [key, { pct: 75 }]),
  );
  assert.match(
    summarize({ REPORT_JOB: "unit-tests", REPORT_CHECK: "failure" }, { total }),
    /Partial\/failed run/,
  );
  assert.match(
    summarize({ REPORT_JOB: "unit-tests", REPORT_CHECK: "success" }, { total }),
    /lines \| 75%/,
  );
});
test("untrusted values cannot inject Markdown", () => {
  const result = summarize({ REPORT_JOB: "<script>", REPORT_CHECK: "[evil](url)" });
  assert.doesNotMatch(result, /<script>|\[evil\]/);
  assert.match(result, /unknown \| not run/);
});

test("test counts are numeric only, never assertion or console content", () => {
  const counts = {
    numTotalTests: 4,
    numPassedTests: 2,
    numFailedTests: 1,
    numPendingTests: 1,
    failureMessage: "secret",
  };
  const result = summarize(
    { REPORT_JOB: "unit-tests", REPORT_CHECK: "failure" },
    undefined,
    counts,
  );
  assert.match(result, /\| 4 \| 2 \| 1 \| 1 \|/);
  assert.doesNotMatch(result, /secret/);
  assert.match(
    summarize({ REPORT_JOB: "unit-tests" }, undefined, { ...counts, numTotalTests: "<html>" }),
    /Test counts unavailable/,
  );
});
