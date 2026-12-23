import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { SystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import {
  ESI_SCOPE_OPEN_WINDOW,
  ESI_SCOPE_READ_ONLINE,
  ESI_SCOPE_WRITE_WAYPOINT,
  GAME_CLIENT_TOKEN,
  KNOWN_TARGETS_TOKEN,
  type GameClient,
  type KnownTargets,
} from "./game-client.port";

/** The ESI credentials of a logged-in character. */
export interface GameViewerAuth {
  readonly characterId: CharacterId;
  readonly accessToken: string;
  readonly scopes: readonly string[];
}

export interface CommandResult {
  readonly status: "sent" | "scopeMissing" | "unknownSystem";
}

/**
 * The commands to a logged-in character's game, and whether it is in it. `auth` is null when the
 * session has no refresh token, which like a missing scope means ESI cannot be asked until the user
 * logs in again. Rejects when the game client fails; a command is never tried twice.
 */
@injectable()
export class ControlGameClientUseCase {
  constructor(
    @inject(GAME_CLIENT_TOKEN) private readonly game: GameClient,
    @inject(KNOWN_TARGETS_TOKEN) private readonly targets: KnownTargets,
  ) {}

  setWaypoint(
    systemId: SystemId,
    clearOthers: boolean,
    auth: GameViewerAuth | null,
  ): Promise<CommandResult> {
    return this.send(systemId, ESI_SCOPE_WRITE_WAYPOINT, auth, (token) =>
      this.game.setWaypoint(systemId, clearOthers, token),
    );
  }

  showInformation(systemId: SystemId, auth: GameViewerAuth | null): Promise<CommandResult> {
    return this.send(systemId, ESI_SCOPE_OPEN_WINDOW, auth, (token) =>
      this.game.openInformation(systemId, token),
    );
  }

  /** null without the scope: then it cannot be told. */
  async isOnline(auth: GameViewerAuth | null): Promise<boolean | null> {
    if (auth === null || !auth.scopes.includes(ESI_SCOPE_READ_ONLINE)) return null;
    return this.game.isOnline(auth.characterId, auth.accessToken);
  }

  private async send(
    systemId: SystemId,
    scope: string,
    auth: GameViewerAuth | null,
    command: (accessToken: string) => Promise<void>,
  ): Promise<CommandResult> {
    if (!(await this.targets.has(systemId))) return { status: "unknownSystem" };
    if (auth === null || !auth.scopes.includes(scope)) return { status: "scopeMissing" };
    await command(auth.accessToken);
    return { status: "sent" };
  }
}

export const CONTROL_GAME_CLIENT_USECASE_TOKEN = createToken<ControlGameClientUseCase>(
  "gameClient.ControlGameClientUseCase",
);
