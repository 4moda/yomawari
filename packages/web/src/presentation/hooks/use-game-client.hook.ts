import type { UniverseSystem } from "@yomawari/shared/universe";
import { useCallback, useMemo, useRef, useState } from "react";
import { useAnalytics } from "../providers/analytics.provider";
import { useGameClientApi } from "../providers/game-client-api.provider";

export type MenuSystem = Pick<UniverseSystem, "id" | "name" | "securityStatus" | "securityBand"> & {
  readonly regionName: string | null;
};

export interface MenuCharacter {
  readonly id: number;
  readonly name: string;
  /** Null when it cannot be told: the character can then be picked. */
  readonly online: boolean | null;
}

export type GameCommand = "destination" | "waypoint" | "information";

/** What the system menu can do. */
export interface SystemMenuActions {
  /** Who a command can go to; none while logged out. For now only the logged-in character. */
  readonly characters: readonly MenuCharacter[];
  /** Asks again who is in the game: when a menu opens. */
  readonly refresh: () => void;
  /** Sends to the character's game. Only ever on the user's own pick. */
  readonly send: (command: GameCommand, character: MenuCharacter, system: MenuSystem) => void;
  readonly copyName: (system: MenuSystem) => void;
}

/**
 * `scopeMissing` and `loggedOut` are cured by logging in again. `unknown`: no answer in time, so the
 * command may or may not have reached the game.
 */
export interface CommandNotice {
  /** One notice per character (and one for the clipboard): a newer one replaces it. */
  readonly key: string;
  /** New for every notice, so that a replaced one starts its time again. */
  readonly serial: number;
  readonly command: GameCommand | "copy";
  readonly outcome: "done" | "scopeMissing" | "loggedOut" | "failed" | "unknown";
  /** Null for the clipboard. */
  readonly characterName: string | null;
  readonly systemName: string;
}

/**
 * The system menu's commands for the logged-in character (null while logged out), and what came of
 * them. A command is sent once; a failed one is not tried again.
 */
export function useGameClient(character: { id: number; name: string } | null) {
  const api = useGameClientApi();
  const analytics = useAnalytics();
  const [online, setOnline] = useState<{ characterId: number; online: boolean | null } | null>(
    null,
  );
  const [notices, setNotices] = useState<readonly CommandNotice[]>([]);
  const serial = useRef(0);
  const id = character?.id ?? null;
  const name = character?.name ?? "";

  const tell = useCallback((notice: Omit<CommandNotice, "serial">) => {
    serial.current += 1;
    const numbered = { ...notice, serial: serial.current };
    setNotices((shown) => [...shown.filter(({ key }) => key !== notice.key), numbered]);
  }, []);
  const dismiss = useCallback((dismissed: number) => {
    setNotices((shown) => shown.filter((notice) => notice.serial !== dismissed));
  }, []);

  const menu = useMemo<SystemMenuActions>(
    () => ({
      characters:
        id === null
          ? []
          : [{ id, name, online: online?.characterId === id ? online.online : null }],
      refresh: () => {
        if (id === null) return;
        void api.online(id).then((result) => {
          setOnline({
            characterId: id,
            online: result.kind === "ok" ? result.value.online : null,
          });
        });
      },
      send: (command, to, system) => {
        const sending =
          command === "information"
            ? api.showInformation(to.id, { systemId: system.id })
            : api.setWaypoint(to.id, { systemId: system.id, mode: command });
        void sending.then((result) => {
          if (command === "destination" && result.kind === "ok" && result.value.status === "sent") {
            analytics?.count("set_destination");
          }
          tell({
            key: String(to.id),
            command,
            characterName: to.name,
            systemName: system.name,
            outcome:
              result.kind === "ok"
                ? result.value.status === "sent"
                  ? "done"
                  : result.value.status
                : result.code === "unauthorized"
                  ? "loggedOut"
                  : result.code === "forbidden" && result.reason === "scopeMissing"
                    ? "scopeMissing"
                    : "failed",
          });
        });
      },
      copyName: (system) => {
        const notice = {
          key: "clipboard",
          command: "copy",
          characterName: null,
          systemName: system.name,
        } as const;
        // Without https or localhost there is no clipboard at all.
        void Promise.resolve()
          .then(() => navigator.clipboard.writeText(system.name))
          .then(
            () => {
              tell({ ...notice, outcome: "done" });
            },
            () => {
              tell({ ...notice, outcome: "failed" });
            },
          );
      },
    }),
    [analytics, api, id, name, online, tell],
  );

  return { menu, notices, dismiss };
}
