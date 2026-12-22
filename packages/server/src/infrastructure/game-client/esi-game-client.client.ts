import { z } from "zod";
import { injectable } from "../../di/injectable";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { SystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import type { GameClient } from "../../application/game-client/game-client.port";
import { deleteExpired, ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";

const ESI_BASE_URL = "https://esi.evetech.net/latest";
/** ESI's cache time for the online state; never remembered longer. */
const ONLINE_CACHE_TTL_MS = 60_000;

const onlineSchema = z.object({ online: z.boolean() });

/** ESI returned a non-2xx status for a game client request. */
export class EsiGameClientError extends Error {
  override readonly name = "EsiGameClientError";

  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** ESI anti-corruption layer for the game client (`/ui/` and the online state). */
@injectable()
export class EsiGameClient implements GameClient {
  private readonly online = new Map<CharacterId, { online: boolean; expiresAtMs: number }>();

  /** `fetchFn` and `now` can be replaced in specs so no request reaches ESI. */
  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async setWaypoint(systemId: SystemId, clearOthers: boolean, accessToken: string): Promise<void> {
    const query = new URLSearchParams({
      add_to_beginning: "false",
      clear_other_waypoints: String(clearOthers),
      destination_id: String(systemId),
    });
    await this.request("POST", `/ui/autopilot/waypoint/?${query.toString()}`, accessToken);
  }

  async openInformation(systemId: SystemId, accessToken: string): Promise<void> {
    const path = `/ui/openwindow/information/?target_id=${String(systemId)}`;
    await this.request("POST", path, accessToken);
  }

  async isOnline(characterId: CharacterId, accessToken: string): Promise<boolean> {
    const cached = this.online.get(characterId);
    if (cached !== undefined && this.now().getTime() < cached.expiresAtMs) return cached.online;
    const path = `/characters/${String(characterId)}/online/`;
    const response = await this.request("GET", path, accessToken);
    const { online } = onlineSchema.parse(await response.json());
    const nowMs = this.now().getTime();
    const latest = nowMs + ONLINE_CACHE_TTL_MS;
    const expires = Date.parse(response.headers.get("expires") ?? "");
    deleteExpired(this.online, nowMs);
    this.online.set(characterId, {
      online,
      expiresAtMs: Number.isFinite(expires) ? Math.min(expires, latest) : latest,
    });
    return online;
  }

  private async request(
    method: "GET" | "POST",
    path: string,
    accessToken: string,
  ): Promise<Response> {
    const response = await this.fetchFn(`${ESI_BASE_URL}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
        "User-Agent": ESI_USER_AGENT,
      },
      signal: AbortSignal.timeout(ESI_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new EsiGameClientError(
        `ESI answered ${String(response.status)} to ${method} ${path}`,
        response.status,
      );
    }
    return response;
  }
}
