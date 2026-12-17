import type { Hono } from "hono";
// Hono v4.13 marks `hono/aws-lambda` deprecated in favor of `@hono/aws-lambda` for v5;
// use the installed v4 adapter until the Hono v5 migration.
import { handle, type LambdaContext, type LambdaEvent } from "hono/aws-lambda";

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

// eslint-disable-next-line @typescript-eslint/no-deprecated
export type AwsLambdaContext = LambdaContext;

export type AwsHttpApiHandler = (
  event: AwsHttpApiEvent,
  context?: AwsLambdaContext,
) => Promise<AwsHttpApiResult>;

/**
 * Adapts an already-composed Hono REST app to an AWS Lambda handler for
 * API Gateway HTTP API payload format version 2.0 (`/api/{proxy+}`).
 */
export function createAwsHttpApiHandler(app: Hono): AwsHttpApiHandler {
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const invoke = handle(app);
  return async (event, context) => {
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    const result = await invoke(event as unknown as LambdaEvent, context);
    return result as AwsHttpApiResult;
  };
}
