import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  INGEST_EVENTS_PATH,
  type IngestEventDto,
  type IngestEventsResponse,
} from "@yomawari/shared/ingest";
import { z } from "zod";
import type { IngestApi } from "../application/ingest-api.port";
import type { ApiResult } from "../application/map-api.port";

const count = z.number().int().min(0);

// The type annotation fails the build if the schema and the shared type drift apart.
const responseSchema: z.ZodType<IngestEventsResponse> = z.object({
  accepted: count,
  duplicates: count,
  ignored: count,
});

/** The ingest API over HTTP, on the same origin (the session cookie goes with it). */
export class IngestApiClient implements IngestApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async post(events: readonly IngestEventDto[]): Promise<ApiResult<IngestEventsResponse>> {
    try {
      const response = await this.fetchFn(INGEST_EVENTS_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ events }),
      });
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = responseSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
