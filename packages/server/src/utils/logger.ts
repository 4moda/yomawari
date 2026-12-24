import { AsyncLocalStorage } from "node:async_hooks";

type LogField =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly string[]
  | Readonly<Record<string, number>>;

interface DiagnosticEvent {
  readonly event: string;
  readonly [key: string]: LogField;
}

const request = new AsyncLocalStorage<{ readonly apiGatewayRequestId?: string }>();

/** Use only the API Gateway context of a trusted Lambda event, never caller headers or body. */
export function withGatewayRequest<T>(event: unknown, run: () => T): T {
  let apiGatewayRequestId: string | undefined;
  if (typeof event === "object" && event !== null && "requestContext" in event) {
    const ctx = event.requestContext;
    if (typeof ctx === "object" && ctx !== null) {
      // HTTP API v2 and WebSocket API define requestId as equivalent to extendedRequestId.
      const id =
        "extendedRequestId" in ctx
          ? ctx.extendedRequestId
          : "requestId" in ctx
            ? ctx.requestId
            : undefined;
      if (typeof id === "string" && /^[A-Za-z0-9_+=/-]{1,128}$/.test(id)) apiGatewayRequestId = id;
    }
  }
  return request.run(apiGatewayRequestId === undefined ? {} : { apiGatewayRequestId }, run);
}

/** The run ID that our EventBridge Scheduler schedules put in their input (infra/ph). */
export function schedulerExecutionId(event: unknown): string | undefined {
  if (typeof event !== "object" || event === null || !("schedulerExecutionId" in event))
    return undefined;
  const id = event.schedulerExecutionId;
  return typeof id === "string" && /^[A-Za-z0-9-]{1,128}$/.test(id) ? id : undefined;
}

/** Keep cloud request diagnostics out of local CLI/server output. */
export function isGatewayRequest(): boolean {
  return request.getStore() !== undefined;
}

function write(level: "debug" | "info" | "warn" | "error", message: DiagnosticEvent): void {
  // With Lambda's native JSON configuration, the single object is the structured message.
  // The runtime adds timestamp, level and awsRequestId (requestId); we supply only Gateway context.
  console[level]({ ...message, ...request.getStore() });
}

export const log = {
  debug: (message: DiagnosticEvent) => {
    write("debug", message);
  },
  info: (message: DiagnosticEvent) => {
    write("info", message);
  },
  warn: (message: DiagnosticEvent) => {
    write("warn", message);
  },
  error: (message: DiagnosticEvent) => {
    write("error", message);
  },
};
