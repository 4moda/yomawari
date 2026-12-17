import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const CI_TEMPLATE_PATH = resolve(REPO_ROOT, "infra/ci.yaml");

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown, label: string): JsonRecord {
  if (!isRecord(value)) {
    throw new Error(`Expected object for ${label}`);
  }
  return value;
}

function loadTemplate(): { raw: string; doc: JsonRecord } {
  const raw = readFileSync(CI_TEMPLATE_PATH, "utf8");
  const parsed: unknown = parse(raw);
  return { raw, doc: asRecord(parsed, "infra/ci.yaml") };
}

function resolveDefaultSub(template: string, defaults: Record<string, string>): string {
  return template.replace(/\$\{([^}]+)\}/g, (_, key: string) => {
    const replacement = defaults[key];
    if (replacement === undefined) {
      throw new Error(`Missing default for parameter ${key}`);
    }
    return replacement;
  });
}

describe("CloudFormation CI bootstrap template (B2 slice 1)", () => {
  const { raw, doc } = loadTemplate();
  const parameters = asRecord(doc["Parameters"], "Parameters");
  const conditions = asRecord(doc["Conditions"], "Conditions");
  const rules = asRecord(doc["Rules"], "Rules");
  const resources = asRecord(doc["Resources"], "Resources");
  const outputs = asRecord(doc["Outputs"], "Outputs");

  const defaultValues: Record<string, string> = {};
  for (const [name, definition] of Object.entries(parameters)) {
    const param = asRecord(definition, `Parameters.${name}`);
    if (typeof param["Default"] === "string") {
      defaultValues[name] = param["Default"];
    }
  }

  it("uses CloudFormation 2010-09-09 and stays scoped to OIDC provider plus dev/prod roles only", () => {
    expect(doc["AWSTemplateFormatVersion"]).toBe("2010-09-09");
    expect(Object.keys(resources).sort()).toEqual([
      "DevDeployRole",
      "GitHubOidcProvider",
      "ProdDeployRole",
    ]);

    expect(asRecord(resources["GitHubOidcProvider"], "GitHubOidcProvider")["Type"]).toBe(
      "AWS::IAM::OIDCProvider",
    );
    expect(asRecord(resources["DevDeployRole"], "DevDeployRole")["Type"]).toBe("AWS::IAM::Role");
    expect(asRecord(resources["ProdDeployRole"], "ProdDeployRole")["Type"]).toBe("AWS::IAM::Role");
  });

  it("contains no hardcoded AWS account IDs or wildcard trust strings in the template", () => {
    // No 12-digit AWS account IDs anywhere in the template (e.g., arn:aws:iam::123456789012:...).
    expect(raw).not.toMatch(/:\d{12}:/);
    // Never allow StringLike or wildcard sub patterns in this template.
    expect(raw).not.toMatch(/\bStringLike\b/);
    expect(raw).not.toMatch(/repo:[^:\s"]+\*/);
  });

  it("constrains repository and environment parameters against wildcards and requires distinct environments", () => {
    expect(defaultValues["GitHubRepository"]).toBe("4moda/yomawari");
    expect(defaultValues["DevEnvironmentName"]).toBe("dev");
    expect(defaultValues["ProdEnvironmentName"]).toBe("prod");
    expect(defaultValues["ExistingGitHubOidcProviderArn"]).toBe("");

    const repoPattern = new RegExp(
      String(asRecord(parameters["GitHubRepository"], "GitHubRepository")["AllowedPattern"]),
    );
    expect(repoPattern.test("4moda/yomawari")).toBe(true);
    expect(repoPattern.test("4moda/*")).toBe(false);
    expect(repoPattern.test("*/yomawari")).toBe(false);
    expect(repoPattern.test("4moda/yomawari:environment:prod")).toBe(false);

    for (const envParamName of ["DevEnvironmentName", "ProdEnvironmentName"]) {
      const envParam = asRecord(parameters[envParamName], envParamName);
      expect(envParam["MinLength"]).toBe(1);
      expect(envParam["MaxLength"]).toBe(64);

      const envPattern = new RegExp(String(envParam["AllowedPattern"]));
      expect(envPattern.test("dev")).toBe(true);
      expect(envPattern.test("prod")).toBe(true);
      expect(envPattern.test("dev-1")).toBe(true);
      expect(envPattern.test("prod_2")).toBe(true);
      expect(envPattern.test("a")).toBe(true);
      expect(envPattern.test("a".repeat(64))).toBe(true);

      // GitHub environment names are case-insensitive; reject uppercase/mixed-case
      // inputs so case-only variants (e.g. "dev" vs "DEV") cannot bypass Fn::Equals.
      expect(envPattern.test("Dev")).toBe(false);
      expect(envPattern.test("DEV")).toBe(false);
      expect(envPattern.test("Prod")).toBe(false);
      expect(envPattern.test("PROD")).toBe(false);
      expect(envPattern.test("dev-A")).toBe(false);

      // Enforce length and character bounds (no empty, overlong, wildcard, or separator chars).
      expect(envPattern.test("")).toBe(false);
      expect(envPattern.test("a".repeat(65))).toBe(false);
      expect(envPattern.test("*")).toBe(false);
      expect(envPattern.test("dev*")).toBe(false);
      expect(envPattern.test("dev:prod")).toBe(false);
      expect(envPattern.test("dev prod")).toBe(false);
      expect(envPattern.test("dev/prod")).toBe(false);
    }

    const oidcArnPattern = new RegExp(
      String(
        asRecord(parameters["ExistingGitHubOidcProviderArn"], "ExistingGitHubOidcProviderArn")[
          "AllowedPattern"
        ],
      ),
    );
    expect(oidcArnPattern.test("")).toBe(true);
    expect(
      oidcArnPattern.test(
        "arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com",
      ),
    ).toBe(true);
    expect(oidcArnPattern.test("arn:aws:iam::111122223333:oidc-provider/example.com")).toBe(false);
    expect(oidcArnPattern.test("*")).toBe(false);

    const distinctRule = asRecord(rules["DistinctEnvironments"], "Rules.DistinctEnvironments");
    const assertions = distinctRule["Assertions"];
    expect(Array.isArray(assertions)).toBe(true);
    expect(assertions).toHaveLength(1);
    const firstAssertion = asRecord(
      (assertions as unknown[])[0],
      "DistinctEnvironments.Assertions[0]",
    );
    expect(firstAssertion["Assert"]).toEqual({
      "Fn::Not": [
        {
          "Fn::Equals": [{ Ref: "DevEnvironmentName" }, { Ref: "ProdEnvironmentName" }],
        },
      ],
    });
    expect(typeof firstAssertion["AssertDescription"]).toBe("string");
    expect((firstAssertion["AssertDescription"] as string).length).toBeGreaterThan(0);
  });

  it("configures GitHub OIDC provider conditionally so an existing account provider can be reused", () => {
    expect(conditions["CreateGitHubOidcProvider"]).toEqual({
      "Fn::Equals": [{ Ref: "ExistingGitHubOidcProviderArn" }, ""],
    });

    const provider = asRecord(resources["GitHubOidcProvider"], "GitHubOidcProvider");
    expect(provider["Condition"]).toBe("CreateGitHubOidcProvider");

    const props = asRecord(provider["Properties"], "GitHubOidcProvider.Properties");
    expect(props["Url"]).toBe("https://token.actions.githubusercontent.com");
    expect(props["ClientIdList"]).toEqual(["sts.amazonaws.com"]);
    expect(props["ThumbprintList"]).toBeUndefined();
  });

  it("enforces exact StringEquals environment trust isolation with zero wildcards on dev and prod roles", () => {
    const roleSpecs = [
      {
        logicalId: "DevDeployRole",
        expectedRoleNameSub: "${StackPrefix}-ci-dev",
        expectedSubExpr: "repo:${GitHubRepository}:environment:${DevEnvironmentName}",
        expectedDefaultSub: "repo:4moda/yomawari:environment:dev",
      },
      {
        logicalId: "ProdDeployRole",
        expectedRoleNameSub: "${StackPrefix}-ci-prod",
        expectedSubExpr: "repo:${GitHubRepository}:environment:${ProdEnvironmentName}",
        expectedDefaultSub: "repo:4moda/yomawari:environment:prod",
      },
    ] as const;

    const seenSubs = new Set<string>();
    const seenRoleNames = new Set<string>();

    for (const spec of roleSpecs) {
      const role = asRecord(resources[spec.logicalId], spec.logicalId);
      const props = asRecord(role["Properties"], `${spec.logicalId}.Properties`);

      expect(props["RoleName"]).toEqual({ "Fn::Sub": spec.expectedRoleNameSub });
      seenRoleNames.add(spec.expectedRoleNameSub);

      expect(typeof props["MaxSessionDuration"]).toBe("number");
      expect(props["MaxSessionDuration"]).toBeLessThanOrEqual(3600);

      const trustDoc = asRecord(
        props["AssumeRolePolicyDocument"],
        `${spec.logicalId}.AssumeRolePolicyDocument`,
      );
      expect(trustDoc["Version"]).toBe("2012-10-17");

      const statements = trustDoc["Statement"];
      expect(Array.isArray(statements)).toBe(true);
      expect(statements).toHaveLength(1);

      const stmt = asRecord((statements as unknown[])[0], `${spec.logicalId}.Statement[0]`);
      expect(stmt["Effect"]).toBe("Allow");
      expect(stmt["Action"]).toBe("sts:AssumeRoleWithWebIdentity");

      // Principal must ONLY be the conditional GitHub OIDC provider ARN.
      const principal = asRecord(stmt["Principal"], `${spec.logicalId}.Principal`);
      expect(Object.keys(principal)).toEqual(["Federated"]);
      expect(principal["Federated"]).toEqual({
        "Fn::If": [
          "CreateGitHubOidcProvider",
          { "Fn::GetAtt": ["GitHubOidcProvider", "Arn"] },
          { Ref: "ExistingGitHubOidcProviderArn" },
        ],
      });

      // Condition must ONLY use StringEquals with exact aud and sub claims.
      const condition = asRecord(stmt["Condition"], `${spec.logicalId}.Condition`);
      expect(Object.keys(condition)).toEqual(["StringEquals"]);

      const stringEquals = asRecord(condition["StringEquals"], `${spec.logicalId}.StringEquals`);
      expect(Object.keys(stringEquals).sort()).toEqual([
        "token.actions.githubusercontent.com:aud",
        "token.actions.githubusercontent.com:sub",
      ]);
      expect(stringEquals["token.actions.githubusercontent.com:aud"]).toBe("sts.amazonaws.com");

      const subClaim = asRecord(
        stringEquals["token.actions.githubusercontent.com:sub"],
        `${spec.logicalId}.sub`,
      );
      expect(subClaim).toEqual({ "Fn::Sub": spec.expectedSubExpr });

      const resolvedSub = resolveDefaultSub(spec.expectedSubExpr, defaultValues);
      expect(resolvedSub).toBe(spec.expectedDefaultSub);
      expect(resolvedSub).not.toMatch(/[*?]/);
      seenSubs.add(resolvedSub);
    }

    expect(seenSubs.size).toBe(2);
    expect(seenRoleNames.size).toBe(2);
  });

  it("keeps both roles intentionally inert with no attached managed or inline permissions", () => {
    for (const logicalId of ["DevDeployRole", "ProdDeployRole"]) {
      const role = asRecord(resources[logicalId], logicalId);
      const props = asRecord(role["Properties"], `${logicalId}.Properties`);

      expect(props["ManagedPolicyArns"]).toBeUndefined();
      expect(props["Policies"]).toBeUndefined();
      expect(props["PermissionsBoundary"]).toBeUndefined();
    }
  });

  it("exports only the OIDC provider ARN and dev/prod role ARNs as stack outputs", () => {
    expect(Object.keys(outputs).sort()).toEqual([
      "DevDeployRoleArn",
      "GitHubOidcProviderArn",
      "ProdDeployRoleArn",
    ]);

    expect(
      asRecord(outputs["GitHubOidcProviderArn"], "Outputs.GitHubOidcProviderArn")["Value"],
    ).toEqual({
      "Fn::If": [
        "CreateGitHubOidcProvider",
        { "Fn::GetAtt": ["GitHubOidcProvider", "Arn"] },
        { Ref: "ExistingGitHubOidcProviderArn" },
      ],
    });
    expect(asRecord(outputs["DevDeployRoleArn"], "Outputs.DevDeployRoleArn")["Value"]).toEqual({
      "Fn::GetAtt": ["DevDeployRole", "Arn"],
    });
    expect(asRecord(outputs["ProdDeployRoleArn"], "Outputs.ProdDeployRoleArn")["Value"]).toEqual({
      "Fn::GetAtt": ["ProdDeployRole", "Arn"],
    });
  });
});
