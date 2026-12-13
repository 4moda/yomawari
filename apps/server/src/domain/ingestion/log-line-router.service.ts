import {
  createIntelMessageReceived,
  type IntelMessageReceived,
} from "./intel-message-received.event";
import type { LogLine } from "./log-line.value";

/**
 * The event a line becomes, or null when no context wants it: only chat lines of the user's intel
 * channels are taken (game log lines come later). Channel names are compared without case.
 */
export function routeLogLine(
  line: LogLine,
  intelChannels: readonly string[],
): IntelMessageReceived | null {
  if (line.kind !== "chat") return null;
  const channel = line.channel.toLowerCase();
  const isIntel = intelChannels.some((name) => name.toLowerCase() === channel);
  return isIntel ? createIntelMessageReceived(line) : null;
}
