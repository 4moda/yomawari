import type { KillmailFiles } from "../../application/activity/killmail-files.port";

/** Exposes the feed's stored files to the HTTP routes. */
export type KillmailFilesController = KillmailFiles;
export type {
  LatestKillmails,
  NamedKillmail,
  SystemKillmails,
} from "../../application/activity/killmail-files.port";
