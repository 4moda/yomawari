import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { Validator } from "@seriousme/openapi-schema-validator";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const OPENAPI_PATH = resolve(REPO_ROOT, "docs/cloud/openapi.yaml");
const OPENAPI_FILES_PATH = resolve(REPO_ROOT, "docs/cloud/openapi-files.yaml");
const ASYNCAPI_PATH = resolve(REPO_ROOT, "docs/cloud/asyncapi.yaml");

const ALLOWED_GROUPS = new Set(["entity", "value", "concept", "command", "envelope"]);

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function loadYaml(filePath: string): JsonRecord {
  const raw: unknown = parse(readFileSync(filePath, "utf8"));
  if (!isRecord(raw)) throw new Error(`${filePath} did not parse to an object`);
  return raw;
}

/** Collects every local JSON Pointer (`#/...`) referenced anywhere in a YAML document. */
function collectRefs(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, out);
  } else if (isRecord(node)) {
    if (typeof node["$ref"] === "string") out.push(node["$ref"]);
    for (const value of Object.values(node)) collectRefs(value, out);
  }
  return out;
}

/** Resolves a local `#/a/b/c` pointer inside a document; returns undefined if missing. */
function resolvePointer(doc: JsonRecord, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  const parts = ref
    .slice(2)
    .split("/")
    .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current: unknown = doc;
  for (const part of parts) {
    if (!isRecord(current) || !Object.hasOwn(current, part)) return undefined;
    current = current[part];
  }
  return current;
}

/**
 * Normalizes OpenAPI 3.0 (`nullable: true`, `enum: [x]`) and AsyncAPI / JSON Schema
 * (`type: [T, "null"]`, `const: x`) so shared schemas can be compared for structural equality.
 */
function normalizeSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(normalizeSchema);
  if (!isRecord(node)) return node;

  const out: JsonRecord = {};
  let isNullable = false;
  let baseType: unknown = undefined;

  for (const [key, value] of Object.entries(node)) {
    if (key === "properties" && isRecord(value)) {
      // Property names (such as `type` or `const`) are keys, not JSON Schema keywords.
      const props: JsonRecord = {};
      for (const [propName, propSchema] of Object.entries(value)) {
        props[propName] = normalizeSchema(propSchema);
      }
      out[key] = props;
      continue;
    }
    if (key === "nullable" && typeof value === "boolean") {
      if (value) isNullable = true;
      continue;
    }
    if (key === "type" && (typeof value === "string" || Array.isArray(value))) {
      if (Array.isArray(value)) {
        const nonNull = value.filter((t) => t !== "null");
        if (nonNull.length !== value.length) isNullable = true;
        baseType = nonNull.length === 1 ? nonNull[0] : nonNull;
      } else {
        baseType = value;
      }
      continue;
    }
    if (key === "const") {
      out["enum"] = [normalizeSchema(value)];
      continue;
    }
    out[key] = normalizeSchema(value);
  }

  if (baseType !== undefined) {
    out["type"] = isNullable && typeof baseType === "string" ? [baseType, "null"] : baseType;
  } else if (isNullable) {
    out["nullable"] = true;
  }
  return out;
}

function getSchemas(doc: JsonRecord): Record<string, JsonRecord> {
  const components = doc["components"];
  if (!isRecord(components) || !isRecord(components["schemas"])) return {};
  const result: Record<string, JsonRecord> = {};
  for (const [name, schema] of Object.entries(components["schemas"])) {
    if (isRecord(schema)) result[name] = schema;
  }
  return result;
}

describe("cloud API specifications (R1b)", () => {
  const specs = [
    { name: "openapi.yaml", doc: loadYaml(OPENAPI_PATH) },
    { name: "openapi-files.yaml", doc: loadYaml(OPENAPI_FILES_PATH) },
    { name: "asyncapi.yaml", doc: loadYaml(ASYNCAPI_PATH) },
  ];

  it("validates openapi.yaml and openapi-files.yaml against the OpenAPI 3.0 schema", async () => {
    for (const filePath of [OPENAPI_PATH, OPENAPI_FILES_PATH]) {
      const validator = new Validator();
      const result = await validator.validate(filePath);
      expect(result.valid, JSON.stringify(result.errors)).toBe(true);
      expect(validator.version).toBe("3.0");
    }
  });

  it("resolves every local $ref in all three specifications without cross-file references", () => {
    for (const { name, doc } of specs) {
      for (const ref of collectRefs(doc)) {
        expect(ref, `${name} has non-local $ref ${ref}`).toMatch(/^#\//);
        expect(resolvePointer(doc, ref), `${name} has dangling $ref ${ref}`).toBeDefined();
      }
    }
  });

  it("requires every schema to have a valid x-group and existing x-domain file", () => {
    for (const { name, doc } of specs) {
      for (const [schemaName, schema] of Object.entries(getSchemas(doc))) {
        const group = schema["x-group"];
        expect(
          typeof group === "string" && ALLOWED_GROUPS.has(group),
          `${name} schema ${schemaName} must have valid x-group`,
        ).toBe(true);

        const domainPath = schema["x-domain"];
        if (domainPath !== undefined) {
          expect(typeof domainPath, `${name} schema ${schemaName} x-domain`).toBe("string");
          if (typeof domainPath === "string") {
            const stat = statSync(resolve(REPO_ROOT, domainPath), { throwIfNoEntry: false });
            expect(
              stat?.isFile() === true,
              `${name} schema ${schemaName} x-domain is not an existing file: ${domainPath}`,
            ).toBe(true);
          }
        }
      }
    }
  });

  it("keeps every openapi.yaml path under /api/ and every openapi-files.yaml path under /killmails/", () => {
    const apiPaths = Object.keys((specs[0]?.doc["paths"] as JsonRecord | undefined) ?? {});
    const filePaths = Object.keys((specs[1]?.doc["paths"] as JsonRecord | undefined) ?? {});
    expect(apiPaths.length).toBeGreaterThan(0);
    expect(filePaths.length).toBeGreaterThan(0);
    for (const path of apiPaths) expect(path).toMatch(/^\/api\//);
    for (const path of filePaths) expect(path).toMatch(/^\/killmails\//);
  });

  it("keeps identically named schemas equal across the three specifications", () => {
    const byName = new Map<string, { spec: string; normalized: unknown }[]>();
    for (const { name, doc } of specs) {
      for (const [schemaName, schema] of Object.entries(getSchemas(doc))) {
        const list = byName.get(schemaName) ?? [];
        list.push({ spec: name, normalized: normalizeSchema(schema) });
        byName.set(schemaName, list);
      }
    }

    const sharedNames: string[] = [];
    for (const [schemaName, entries] of byName.entries()) {
      if (entries.length < 2) continue;
      sharedNames.push(schemaName);
      const first = entries[0];
      for (const other of entries.slice(1)) {
        expect(
          other.normalized,
          `Schema ${schemaName} differs between ${first?.spec ?? ""} and ${other.spec}`,
        ).toEqual(first?.normalized);
      }
    }
    expect(sharedNames.sort()).toEqual([
      "ApiError",
      "Killmail",
      "KillmailNames",
      "KillmailParticipant",
      "PublishedKillmail",
    ]);
  });
});
