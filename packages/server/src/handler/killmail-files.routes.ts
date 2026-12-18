import type { KillmailFilesController } from "../presentation/activity/killmail-files.controller";

export function createLatestKillmailFileRoute(
  files: Pick<KillmailFilesController, "latestKillmails">,
) {
  return {
    path: "/killmails/v1/latest.json",
    responses: [200, 401, 404],
    cache: "no-cache, no-store",
    read: () => files.latestKillmails(Date.now()),
  } as const;
}

/** File routes are kept separate from the JSON API table and match openapi-files.yaml. */
export function createKillmailFileRoutes(files: KillmailFilesController) {
  return [
    createLatestKillmailFileRoute(files),
    {
      path: "/killmails/v1/systems/:systemId{[0-9]+}/history.json",
      responses: [200, 304, 401, 404],
      cache: "max-age=1200",
      read: (params: Readonly<Record<string, string>>) =>
        files.systemKillmails(Number(params["systemId"])),
    },
  ] as const;
}
