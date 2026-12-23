import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  jumpBridgesPath,
  jumpBridgesSyncPath,
  type JumpBridgesResponse,
} from "@yomawari/shared/jump-bridges";
import { z } from "zod";
import type { JumpBridgesApi } from "../application/jump-bridges-api.port";
import type { ApiResult } from "../application/api-result.port";

// The type annotation fails the build if the schema and the shared JumpBridgesResponse drift apart.
const jumpBridgesSchema: z.ZodType<JumpBridgesResponse> = z.object({
  bridges: z.array(
    z.object({
      from: z.number().int(),
      to: z.number().int(),
      kind: z.literal("jumpBridge"),
    }),
  ),
  syncDue: z.boolean().exactOptional(),
});

/** The jump bridges API over HTTP, on the same origin (the session cookie goes with it). */
export class JumpBridgesApiClient implements JumpBridgesApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  async get(characterId: number): Promise<ApiResult<JumpBridgesResponse>> {
    return this.request(jumpBridgesPath(characterId));
  }

  async sync(characterId: number): Promise<ApiResult<JumpBridgesResponse>> {
    return this.request(jumpBridgesSyncPath(characterId), { method: "POST" });
  }

  private async request(path: string, init?: RequestInit): Promise<ApiResult<JumpBridgesResponse>> {
    try {
      const response = await (init === undefined ? this.fetchFn(path) : this.fetchFn(path, init));
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) {
        const { code, reason } = body.error;
        return { kind: "error", code, ...(reason === undefined ? {} : { reason }) };
      }
      const parsed = jumpBridgesSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
