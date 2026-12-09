import type { LocalAnalyzeResponse } from "@yomawari/shared/local";
import type { ApiResult } from "./map-api.port";

/** The local chat analysis API as the Local page needs it. Implemented in infrastructure. */
export interface LocalApi {
  /** Analyzes newline-separated pilot names pasted from Local and returns per-pilot assessments. */
  analyze(text: string): Promise<ApiResult<LocalAnalyzeResponse>>;
}
