import type { IngestEventDto, IngestEventsResponse } from "@yomawari/shared/ingest";
import type { ApiResult } from "./api-result.port";

/** The API that takes log lines (ADR 0015). Implemented in infrastructure. */
export interface IngestApi {
  /** Posts at most INGEST_EVENTS_MAX lines. */
  post(
    events: readonly IngestEventDto[],
    characterId: number,
  ): Promise<ApiResult<IngestEventsResponse>>;
}
