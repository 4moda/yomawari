/** Path of the server health check. */
export const HEALTH_PATH = "/api/health";

/** Body returned by the health check. */
export interface HealthResponse {
  readonly status: "ok";
  /** The release tag (or "dev" locally). */
  readonly version: string;
}

/** Checks a value received over HTTP before it is trusted as a HealthResponse. */
export function isHealthResponse(value: unknown): value is HealthResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "status" in value &&
    value.status === "ok" &&
    "version" in value &&
    typeof value.version === "string"
  );
}
