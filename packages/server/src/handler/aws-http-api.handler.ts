import { withGatewayRequest } from "../utils/logger";
import type { Hono } from "hono";
import { apiError } from "@yomawari/shared/api-error";

/**
 * AWS API Gateway HTTP API Lambda proxy integration event (payload format version 2.0).
 * Matches the official AWS v2.0 schema, where fields such as `body`, `cookies`,
 * `queryStringParameters`, `pathParameters`, `authentication`, and `authorizer` are omitted
 * when absent.
 */
export interface AwsHttpApiEvent {
  readonly version: "2.0";
  readonly routeKey: string;
  readonly rawPath: string;
  readonly rawQueryString: string;
  readonly cookies?: readonly string[];
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly queryStringParameters?: Readonly<Record<string, string | undefined>>;
  readonly pathParameters?: Readonly<Record<string, string | undefined>>;
  readonly stageVariables?: Readonly<Record<string, string | undefined>>;
  readonly body?: string | null;
  readonly isBase64Encoded: boolean;
  readonly requestContext: {
    readonly accountId: string;
    readonly apiId: string;
    readonly domainName: string;
    readonly domainPrefix: string;
    readonly http: {
      readonly method: string;
      readonly path: string;
      readonly protocol: string;
      readonly sourceIp: string;
      readonly userAgent: string;
    };
    readonly requestId: string;
    readonly routeKey: string;
    readonly stage: string;
    readonly time: string;
    readonly timeEpoch: number;
    readonly authentication?: unknown;
    readonly authorizer?: Readonly<Record<string, unknown>>;
  };
}

/**
 * AWS API Gateway HTTP API Lambda proxy integration response (payload format version 2.0).
 * Response `Set-Cookie` values are returned in `cookies` rather than `headers`.
 */
export interface AwsHttpApiResult {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly isBase64Encoded: boolean;
  readonly cookies?: readonly string[];
}

/** Minimal AWS Lambda runtime context passed by the Node.js Lambda runtime. */
export interface AwsLambdaContext {
  readonly awsRequestId: string;
  readonly functionName: string;
  readonly functionVersion: string;
  readonly invokedFunctionArn: string;
  readonly memoryLimitInMB: string;
  readonly logGroupName: string;
  readonly logStreamName: string;
  readonly callbackWaitsForEmptyEventLoop: boolean;
  getRemainingTimeInMillis(): number;
}

export type AwsHttpApiHandler = (
  event: AwsHttpApiEvent,
  context?: AwsLambdaContext,
) => Promise<AwsHttpApiResult>;

const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Adapts an already-composed Hono REST app to an AWS Lambda handler for
 * API Gateway HTTP API payload format version 2.0 (`/api/{proxy+}`).
 *
 * Converts v2 events directly to Fetch `Request` objects without logging raw
 * `Request`/`URL` construction errors (which can contain query strings such as
 * SSO `code`/`state` or sensitive headers). Malformed payloads fail closed with
 * a generic 400 response.
 */
export function createAwsHttpApiHandler(app: Hono): AwsHttpApiHandler {
  return (event, context) =>
    withGatewayRequest(event, async () => {
      const request = toFetchRequest(event);
      if (request === null) return invalidRequestResult();
      // Cloud mutations are browser-only: require Origin before entering the shared app.
      // Its HTTP handler checks the exact configured origin and Sec-Fetch-Site; local clients
      // may still omit Origin. GET SSO redirects keep their state/PKCE protection.
      if (!SAFE_METHODS.has(request.method) && !request.headers.has("origin")) {
        return {
          statusCode: 403,
          headers: {
            "content-type": "application/json; charset=UTF-8",
            "cache-control": "no-store",
          },
          body: JSON.stringify(apiError("forbidden", "Same-origin request required")),
          isBase64Encoded: false,
        };
      }
      const response = await app.fetch(request, {
        event,
        requestContext: event.requestContext,
        lambdaContext: context,
      });
      return toAwsHttpApiResult(response);
    });
}

function invalidRequestResult(): AwsHttpApiResult {
  return {
    statusCode: 400,
    headers: { "content-type": "application/json; charset=UTF-8" },
    body: JSON.stringify(apiError("badRequest", "Invalid request")),
    isBase64Encoded: false,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findHeaderIgnoreCase(
  headers: Record<string, unknown>,
  targetName: string,
): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === targetName && typeof value === "string") {
      return value;
    }
  }
  return undefined;
}

function toFetchRequest(event: unknown): Request | null {
  try {
    if (!isRecord(event) || event["version"] !== "2.0") return null;

    const rawPath = event["rawPath"];
    const rawQueryString = event["rawQueryString"];
    const isBase64Encoded = event["isBase64Encoded"];
    const requestContext = event["requestContext"];
    if (
      typeof rawPath !== "string" ||
      !rawPath.startsWith("/") ||
      typeof rawQueryString !== "string" ||
      typeof isBase64Encoded !== "boolean" ||
      !isRecord(requestContext)
    ) {
      return null;
    }

    const http = requestContext["http"];
    if (!isRecord(http) || typeof http["method"] !== "string" || http["method"].length === 0) {
      return null;
    }

    const rawHeaders = event["headers"];
    if (rawHeaders !== undefined && !isRecord(rawHeaders)) return null;

    const contextDomain = requestContext["domainName"];
    const domainName =
      typeof contextDomain === "string" && contextDomain.length > 0
        ? contextDomain
        : rawHeaders !== undefined
          ? findHeaderIgnoreCase(rawHeaders, "host")
          : undefined;
    if (typeof domainName !== "string" || domainName.length === 0) return null;

    const baseUrl = new URL(`https://${domainName}`);
    if (
      baseUrl.pathname !== "/" ||
      baseUrl.search !== "" ||
      baseUrl.hash !== "" ||
      baseUrl.username !== "" ||
      baseUrl.password !== ""
    ) {
      return null;
    }

    const query = rawQueryString.length > 0 ? `?${rawQueryString}` : "";
    const url = new URL(`${baseUrl.origin}${rawPath}${query}`);
    if (url.origin !== baseUrl.origin) return null;

    const headers = new Headers();
    if (rawHeaders !== undefined) {
      for (const [key, value] of Object.entries(rawHeaders)) {
        if (value === undefined) continue;
        if (typeof value !== "string") return null;
        headers.set(key, value);
      }
    }

    // Per AWS HTTP API payload format 2.0, API Gateway extracts incoming Cookie
    // headers into `event.cookies` and removes `cookie` from `event.headers`.
    const rawCookies = event["cookies"];
    if (rawCookies !== undefined) {
      if (!Array.isArray(rawCookies)) return null;
      const cookies: string[] = [];
      for (const entry of rawCookies) {
        if (typeof entry !== "string") return null;
        cookies.push(entry);
      }
      if (cookies.length > 0) {
        headers.set("cookie", cookies.join("; "));
      }
    }

    const init: RequestInit = {
      method: http["method"],
      headers,
    };

    const rawBody = event["body"];
    if (rawBody !== undefined && rawBody !== null) {
      if (typeof rawBody !== "string") return null;
      if (rawBody.length > 0) {
        let bodyBytes: Uint8Array<ArrayBuffer>;
        if (isBase64Encoded) {
          if (!BASE64_PATTERN.test(rawBody)) return null;
          const decoded = Buffer.from(rawBody, "base64");
          bodyBytes = new Uint8Array(decoded.byteLength);
          bodyBytes.set(decoded);
        } else {
          bodyBytes = new TextEncoder().encode(rawBody);
        }
        init.body = bodyBytes;
        headers.set("content-length", String(bodyBytes.byteLength));
      }
    }

    return new Request(url, init);
  } catch {
    return null;
  }
}

async function toAwsHttpApiResult(response: Response): Promise<AwsHttpApiResult> {
  const cookies = response.headers.getSetCookie();
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    if (name.toLowerCase() !== "set-cookie") {
      headers[name] = value;
    }
  });

  const bytes = new Uint8Array(await response.arrayBuffer());
  const isBase64Encoded = bytes.byteLength > 0 && isBinaryResponse(response.headers);
  const body =
    bytes.byteLength === 0
      ? ""
      : isBase64Encoded
        ? Buffer.from(bytes).toString("base64")
        : new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);

  return {
    statusCode: response.status,
    headers,
    body,
    isBase64Encoded,
    ...(cookies.length > 0 ? { cookies } : {}),
  };
}

function isBinaryResponse(headers: Headers): boolean {
  const contentEncoding = headers.get("content-encoding");
  if (contentEncoding !== null && contentEncoding !== "" && !/^identity$/i.test(contentEncoding)) {
    return true;
  }
  const contentType = headers.get("content-type");
  if (contentType === null) return false;
  if (/^application\/vnd\.(?:apple\.installer|mozilla\.xul)\+xml\s*(?:;|$)/i.test(contentType)) {
    return true;
  }
  return !/^text\/(?:plain|html|css|javascript|csv)|(?:\/|\+)(?:json|xml)\s*(?:;|$)/i.test(
    contentType,
  );
}
