import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  jumpBridgesPath,
  type JumpBridgeEndDto,
  type JumpBridgesResponse,
} from "@yomawari/shared/jump-bridges";
import { z } from "zod";
import type { JumpBridgesApi } from "../application/jump-bridges-api.port";
import type { ApiResult } from "../application/map-api.port";

const endSchema: z.ZodType<JumpBridgeEndDto> = z.object({
  id: z.number().int(),
  name: z.string(),
  securityStatus: z.number(),
  securityBand: z.enum(["high", "low", "null", "wormhole"]),
});

// The type annotation fails the build if the schema and the shared JumpBridgesResponse drift apart.
const jumpBridgesSchema: z.ZodType<JumpBridgesResponse> = z.object({
  bridges: z.array(z.object({ from: endSchema, to: endSchema })),
});

/** The jump bridges API over HTTP, on the same origin (the session cookie goes with it). */
export class JumpBridgesApiClient implements JumpBridgesApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async get(characterId: number): Promise<ApiResult<JumpBridgesResponse>> {
    try {
      const response = await this.fetchFn(jumpBridgesPath(characterId));
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = jumpBridgesSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
