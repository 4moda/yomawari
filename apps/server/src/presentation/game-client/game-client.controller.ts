import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import {
  WAYPOINT_MODES,
  type GameCommandResponse,
  type GameOnlineResponse,
} from "@yomawari/shared/game-client";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "../../shared-kernel/character-id.value";
import { toSystemId, type SystemId } from "../../shared-kernel/system-id.value";
import {
  CONTROL_GAME_CLIENT_USECASE_TOKEN,
  type CommandResult,
  type ControlGameClientUseCase,
  type GameViewerAuth,
} from "../../application/game-client/control-game-client.usecase";

/** What the routes got for the session. `refreshFailed`: EVE SSO gave no token this time. */
export interface GameEsiToken {
  readonly token: GameViewerAuth | null;
  readonly refreshFailed?: boolean;
}

/**
 * The game client endpoints for a logged-in character. Knows nothing about HTTP: the routes check
 * the login and pass the session's character and its ESI token here.
 */
@injectable()
export class GameClientController {
  constructor(
    @inject(CONTROL_GAME_CLIENT_USECASE_TOKEN) private readonly game: ControlGameClientUseCase,
  ) {}

  /** Never an error: an online state that cannot be read is unknown. */
  async online({ token }: GameEsiToken): Promise<GameOnlineResponse> {
    try {
      return { online: await this.game.isOnline(token) };
    } catch (error) {
      console.warn(`Could not load the online state: ${messageOf(error)}`);
      return { online: null };
    }
  }

  waypoint(
    body: unknown,
    sessionCharacter: CharacterId,
    esi: GameEsiToken,
  ): Promise<GameCommandResponse | ApiErrorResponse> {
    const mode = field(body, "mode");
    if (!WAYPOINT_MODES.some((known) => known === mode)) {
      return Promise.resolve(
        apiError("badRequest", `mode must be one of ${WAYPOINT_MODES.join(", ")}`),
      );
    }
    return this.command(body, sessionCharacter, esi, (systemId, token) =>
      this.game.setWaypoint(systemId, mode === "destination", token),
    );
  }

  information(
    body: unknown,
    sessionCharacter: CharacterId,
    esi: GameEsiToken,
  ): Promise<GameCommandResponse | ApiErrorResponse> {
    return this.command(body, sessionCharacter, esi, (systemId, token) =>
      this.game.showInformation(systemId, token),
    );
  }

  private async command(
    body: unknown,
    sessionCharacter: CharacterId,
    { token, refreshFailed = false }: GameEsiToken,
    send: (systemId: SystemId, token: GameViewerAuth | null) => Promise<CommandResult>,
  ): Promise<GameCommandResponse | ApiErrorResponse> {
    const characterId = field(body, "characterId");
    const systemId = field(body, "systemId");
    if (!isId(characterId) || !isId(systemId)) {
      return apiError("badRequest", "characterId and systemId must be positive integers");
    }
    if (characterId !== sessionCharacter) {
      return apiError("forbidden", "The session is another character's");
    }
    if (refreshFailed) return unavailable();
    try {
      const { status } = await send(toSystemId(systemId), token);
      if (status === "unknownSystem") return apiError("notFound", "No such solar system");
      return { status };
    } catch (error) {
      // Never log tokens; only the upstream failure message goes to the log.
      console.warn(`Could not send a command to the game: ${messageOf(error)}`);
      // Given up on an answer: ESI may still carry the command out, so it has not failed.
      if (error instanceof Error && error.name === "TimeoutError") return { status: "unknown" };
      return unavailable();
    }
  }
}

function field(body: unknown, name: string): unknown {
  return typeof body === "object" && body !== null
    ? (body as Record<string, unknown>)[name]
    : undefined;
}

function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function unavailable(): ApiErrorResponse {
  return apiError("unavailable", "The command could not be sent");
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const GAME_CLIENT_CONTROLLER_TOKEN = createToken<GameClientController>(
  "gameClient.GameClientController",
);
