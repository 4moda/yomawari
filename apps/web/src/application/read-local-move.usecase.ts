import {
  isLocalChannel,
  parseLocalMoves,
  parseLogFileName,
  selectLocalLog,
  type LocalMove,
} from "../domain/chat-log.service";
import { decodeLog } from "./list-chat-channels.usecase";
import type { LogFolder } from "./log-folder.port";

const HEADER_BYTES = 4096;
const TAIL_BYTES = 65536;

export type LocalMoveResult =
  | { readonly status: "move"; readonly move: LocalMove }
  | { readonly status: "permission" | "missing" | "unrecognized" | "read" | "stale" };

/** Reads only a bounded tail from a verified Local log. No chat content leaves this function. */
export async function readLocalMove(
  folder: LogFolder,
  characterId: number,
  isActive: () => boolean,
): Promise<LocalMoveResult> {
  const result = await read(folder, characterId, isActive);
  return isActive() ? result : { status: "stale" };
}

async function read(
  folder: LogFolder,
  characterId: number,
  isActive: () => boolean,
): Promise<LocalMoveResult> {
  const stale = (): LocalMoveResult => ({ status: "stale" });
  try {
    if (!isActive()) return stale();
    if (!(await folder.mayRead())) return { status: "permission" };
    const names = await folder.fileNames();
    const candidates: { name: string; headerPrefix: string; file: Blob }[] = [];
    for (const name of names) {
      if (!isActive()) return stale();
      const metadata = parseLogFileName(name);
      if (
        metadata === null ||
        metadata.characterId !== characterId ||
        !isLocalChannel(metadata.prefix)
      )
        continue;
      const file = await folder.read(name);
      const bytes = await file.slice(0, HEADER_BYTES).arrayBuffer();
      const prefix = decodeLog(bytes.slice(0, bytes.byteLength & ~1));
      candidates.push({ name, headerPrefix: prefix, file });
    }
    if (!isActive()) return stale();
    const selected = selectLocalLog(candidates, characterId);
    if (selected === null) return { status: "missing" };
    const selectedTime = parseLogFileName(selected)?.startedAt ?? -Infinity;
    // An unverified newer file may be a rotation whose header is still being written.
    if (
      candidates.some(
        (candidate) =>
          candidate.name !== selected &&
          (parseLogFileName(candidate.name)?.startedAt ?? -Infinity) >= selectedTime,
      )
    ) {
      return { status: "unrecognized" };
    }
    const file = candidates.find((candidate) => candidate.name === selected)?.file;
    if (file === undefined) return { status: "missing" };
    if (file.size % 2 !== 0) return { status: "unrecognized" };
    const end = file.size;
    const start = Math.max(0, end - TAIL_BYTES);
    let tail = decodeLog(await file.slice(start, end).arrayBuffer());
    if (start > 0) {
      const delimiter = tail.indexOf("\n");
      if (delimiter < 0) return { status: "unrecognized" };
      tail = tail.slice(delimiter + 1);
    }
    if (!tail.endsWith("\n")) return { status: "unrecognized" };
    let move: LocalMove | undefined;
    for (const row of tail.split("\n").slice(0, -1)) {
      const parsed = parseLocalMoves(`${row}\n`)[0];
      if (parsed !== undefined) {
        move = parsed;
      } else if (move !== undefined) {
        // Only a narrow, complete English player row is safe to ignore. System-like
        // speakers and other formats may represent an unrecognized movement.
        const chat =
          /^\uFEFF*\[ (\d{4})\.(\d{2})\.(\d{2}) (\d{2}:\d{2}:\d{2}) \] ([A-Za-z0-9][A-Za-z0-9 ' -]*[A-Za-z0-9]|[A-Za-z0-9]) > ([^\r\n]+)\r?$/.exec(
            row,
          );
        const speaker = chat?.[5]?.toLowerCase() ?? "";
        const timestamp = `${String(chat?.[1])}-${String(chat?.[2])}-${String(chat?.[3])}T${String(chat?.[4])}Z`;
        const time = Date.parse(timestamp);
        if (
          chat === null ||
          !Number.isFinite(time) ||
          new Date(time).toISOString() !== timestamp.replace("Z", ".000Z") ||
          /system|eve|ccp/i.test(speaker)
        ) {
          return { status: "unrecognized" };
        }
      }
    }
    if (!isActive()) return stale();
    if (!(await folder.mayRead())) return { status: "permission" };
    if (!isActive()) return stale();
    return move === undefined ? { status: "unrecognized" } : { status: "move", move };
  } catch {
    if (!isActive()) return stale();
    return { status: (await folder.mayRead().catch(() => false)) ? "read" : "permission" };
  }
}
