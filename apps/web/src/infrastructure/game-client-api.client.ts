import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  gameInformationPath,
  gameOnlinePath,
  gameWaypointPath,
  type GameCommandResponse,
  type GameInformationRequest,
  type GameOnlineResponse,
  type GameWaypointRequest,
} from "@yomawari/shared/game-client";
import { z } from "zod";
import type { GameClientApi } from "../application/game-client-api.port";
import type { ApiResult } from "../application/map-api.port";

// The type annotations fail the build if the schemas and the shared types drift apart.
const onlineSchema: z.ZodType<GameOnlineResponse> = z.object({ online: z.boolean().nullable() });
const commandSchema: z.ZodType<GameCommandResponse> = z.object({
  status: z.enum(["sent", "scopeMissing", "unknown"]),
});

/** A request with no answer by then is given up; the server may still send its command. */
const TIMEOUT_MS = 15_000;

/** The game client API over HTTP, on the same origin (the session cookie goes with it). */
export class GameClientApiClient implements GameClientApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  online(characterId: number): Promise<ApiResult<GameOnlineResponse>> {
    return this.request(onlineSchema, gameOnlinePath(characterId));
  }

  setWaypoint(request: GameWaypointRequest): Promise<ApiResult<GameCommandResponse>> {
    return this.request(commandSchema, gameWaypointPath(request.characterId), request);
  }

  showInformation(request: GameInformationRequest): Promise<ApiResult<GameCommandResponse>> {
    return this.request(commandSchema, gameInformationPath(request.characterId), request);
  }

  /** A GET, or a POST of `body`. Never tried twice. */
  private async request<T>(
    schema: z.ZodType<T>,
    path: string,
    body?: GameInformationRequest,
  ): Promise<ApiResult<T>> {
    try {
      const response = await this.fetchFn(path, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(body !== undefined && {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      });
      const answer: unknown = await response.json();
      if (isApiErrorResponse(answer)) return { kind: "error", code: answer.error.code };
      const parsed = schema.safeParse(answer);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch (error) {
      // A command given up on may still reach the game: that is not a failure.
      if (body !== undefined && error instanceof DOMException && error.name === "TimeoutError") {
        const unknown = schema.safeParse({ status: "unknown" });
        if (unknown.success) return { kind: "ok", value: unknown.data };
      }
      // The server is down or too slow, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
