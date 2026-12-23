import { createServer } from "node:http";
import { getRequestListener } from "@hono/node-server";
import type { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { getCookie, setCookie } from "hono/cookie";
import { ACTIVITY_FILE_PATH } from "@yomawari/shared/activity";
import { apiError, isApiErrorResponse } from "@yomawari/shared/api-error";
import { SOVEREIGNTY_FILE_PATH } from "@yomawari/shared/diplomacy";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { ActivityController } from "../presentation/activity/activity.controller";
import type { KillmailFilesController } from "../presentation/activity/killmail-files.controller";
import type { SovereigntyController } from "../presentation/diplomacy/sovereignty.controller";
import type { AuthController } from "../presentation/identity/auth.controller";
import { createKillmailFileRoutes, createLatestKillmailFileRoute } from "./killmail-files.routes";

/** Creates the Node HTTP server before any listeners are exposed. */
export function createNodeHttpServer(app: Hono, hostname: string, expectedHost?: string) {
  const listen = getRequestListener(app.fetch, { hostname });
  return createServer((request, response) => {
    if (expectedHost && request.headers.host !== expectedHost) {
      response.writeHead(403).end();
      return;
    }
    void listen(request, response);
  });
}

/** Mount the authenticated file endpoints on the same server as the API. */
export function mountKillmailFiles(
  app: Hono,
  files: KillmailFilesController,
  auth: Pick<AuthController, "authenticate">,
  secureCookies: boolean,
): void {
  for (const route of createKillmailFileRoutes(files)) {
    mountKillmailFile(app, route, auth, secureCookies);
  }
}

/** The files that a scheduled Lambda writes in the cloud, public there too. */
export function mountStaticData(
  app: Hono,
  sovereignty: Pick<SovereigntyController, "file">,
  activity: Pick<ActivityController, "file">,
): void {
  for (const [path, controller] of [
    [SOVEREIGNTY_FILE_PATH, sovereignty],
    [ACTIVITY_FILE_PATH, activity],
  ] as const) {
    app.get(path, async (c) => {
      const file = await controller.file();
      const failed = isApiErrorResponse(file);
      c.header("Cache-Control", failed ? "no-store" : "max-age=300");
      return c.json(file, failed ? 503 : 200);
    });
  }
}

/** The isolated account core can serve only the latest snapshot, not historical files. */
export function mountLatestKillmailFile(
  app: Hono,
  files: Pick<KillmailFilesController, "latestKillmails">,
  auth: Pick<AuthController, "authenticate">,
  secureCookies: boolean,
): void {
  mountKillmailFile(app, createLatestKillmailFileRoute(files), auth, secureCookies, true);
}

function mountKillmailFile(
  app: Hono,
  route: ReturnType<typeof createKillmailFileRoutes>[number],
  auth: Pick<AuthController, "authenticate">,
  secureCookies: boolean,
  noStoreOnFailure = false,
): void {
  app.get(route.path, async (c) => {
    if (noStoreOnFailure) c.header("Cache-Control", "no-store");
    const name = `${secureCookies ? "__Host-" : ""}yomawari_session`;
    const session = await auth.authenticate({ login: undefined, session: getCookie(c, name) });
    if (session.characterId === null) {
      if (session.clearSession) {
        setCookie(c, name, "", {
          httpOnly: true,
          sameSite: "Lax",
          path: "/",
          secure: secureCookies,
          maxAge: 0,
        });
      }
      c.header("Cache-Control", "no-store");
      return c.json(apiError("unauthorized", "Login required"), 401);
    }
    const file = route.read(c.req.param());
    if (file === null) return c.json(apiError("notFound", "File not found"), 404);
    const json = JSON.stringify(file);
    c.header("Cache-Control", route.cache);
    if (route.cache !== "no-cache, no-store") {
      const etag = `"${createHash("sha256").update(json).digest("hex")}"`;
      c.header("ETag", etag);
      if (
        c.req
          .header("if-none-match")
          ?.split(",")
          .some((tag) => tag.trim().replace(/^W\//, "") === etag || tag.trim() === "*")
      ) {
        return c.body(null, 304);
      }
    }
    c.header("Content-Type", "application/json");
    c.header("Content-Encoding", "gzip");
    return c.body(new Uint8Array(gzipSync(json)));
  });
}

/** Only expose the three build outputs, never the installed program or user data. */
export function mountInstalledWeb(app: Hono, root: string) {
  const staticFiles = serveStatic({ root });
  app.get("/", serveStatic({ path: "index.html", root }));
  app.get("/licenses.txt", staticFiles);
  app.get("/assets/*", staticFiles);
  app.get("/data/universe.json", staticFiles);
  app.get("/data/ships.json", staticFiles);
}
