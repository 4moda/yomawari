import { channelNameOf, isLocalChannel, parseLogFileName } from "../domain/chat-log.service";
import type { LogFolder } from "./log-folder.port";

/** Channels used longer ago than this are not offered. */
const OFFERED_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
/** The header is at the start of the file, well within this. */
const HEADER_BYTES = 4096;

/** Decodes a part of a log; byte order marks are kept, so that a character stays two bytes. */
export function decodeLog(bytes: ArrayBuffer): string {
  return new TextDecoder("utf-16le", { ignoreBOM: true }).decode(bytes);
}

/** The channel of a log file, from its header; null while the header is not there. */
export async function readChannelName(folder: LogFolder, fileName: string): Promise<string | null> {
  const file = await folder.read(fileName);
  return channelNameOf(decodeLog(await file.slice(0, HEADER_BYTES).arrayBuffer()));
}

/** The channels to choose intel channels from, by name. The Local channel is not one. */
export async function listChatChannels(folder: LogFolder, now: Date): Promise<string[]> {
  // One file for each channel and character is enough: its newest.
  const newest = new Map<string, { fileName: string; startedAt: number }>();
  for (const fileName of await folder.fileNames()) {
    const file = parseLogFileName(fileName);
    // A Local log is left unopened: its file name says what it is.
    if (file === null || isLocalChannel(file.prefix)) continue;
    if (now.getTime() - file.startedAt > OFFERED_MAX_AGE_MS) continue;
    const key = `${file.prefix}_${String(file.characterId)}`;
    if ((newest.get(key)?.startedAt ?? -Infinity) < file.startedAt) {
      newest.set(key, { fileName, startedAt: file.startedAt });
    }
  }
  const channels = new Map<string, string>();
  for (const { fileName } of newest.values()) {
    const channel = await readChannelName(folder, fileName).catch(() => null);
    if (channel !== null && !isLocalChannel(channel)) {
      channels.set(channel.toLowerCase(), channel);
    }
  }
  return [...channels.values()].sort((a, b) => a.localeCompare(b));
}
