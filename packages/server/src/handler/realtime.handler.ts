import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import type { EventStream } from "@yomawari/shared/auth";
import type { NamedKillmail } from "../presentation/activity/killmail-files.controller";

const MAX_CONNECTIONS = 128;
const MAX_MESSAGE_BYTES = 30_000;
const IDLE_MS = 10 * 60 * 1000;

interface LocalTickets {
  issue(
    id: string,
    expiresAt: number,
    binding: string,
  ): { value: string; expiresAt: number } | null;
  verify(ticket: string, binding?: string): string | null;
  invalidate(id: string): void;
  prune(): void;
  clear(): void;
}

interface SocketSession {
  readonly id: string;
  readonly characterId: number;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly scopes: readonly string[];
}

interface LocalIdentity {
  sessionKey(secret: string): string;
  current(id: string): Promise<SocketSession | null>;
}

/** Internal only. Do not send session identity or its scope binding over the socket. */
function bindingFor(session: SocketSession): string {
  return JSON.stringify([
    session.characterId,
    session.createdAt.getTime(),
    session.expiresAt.getTime(),
    [...new Set(session.scopes)].sort(),
  ]);
}

export function createRealtimeHandler(
  webUrl: string,
  secureCookies: boolean,
  tickets: LocalTickets,
  identity: LocalIdentity,
) {
  const origin = new URL(webUrl).origin;
  const cookieName = secureCookies ? "__Host-yomawari_session" : "yomawari_session";
  const ws = new WebSocketServer({ noServer: true, maxPayload: 1024, clientTracking: false });
  const connections = new Map<
    WebSocket,
    { id: string; expiresAt: number; lastSent: number; binding: string }
  >();
  const pending = new Set<import("node:stream").Duplex>();
  let stopped = false;
  let server: Server | undefined;

  function disconnect(socket: WebSocket): void {
    connections.delete(socket);
    socket.terminate();
  }

  async function readSession(id: string): Promise<SocketSession | null> {
    // A store failure closes the connection without exposing credentials or the upgrade URL.
    return identity.current(id).catch(() => null);
  }

  async function maintain(): Promise<void> {
    tickets.prune();
    await Promise.all(
      [...connections].map(async ([socket, connection]) => {
        const session = await readSession(connection.id);
        const now = Date.now();
        if (
          session === null ||
          session.expiresAt.getTime() <= now ||
          bindingFor(session) !== connection.binding ||
          connection.lastSent + IDLE_MS <= now
        ) {
          disconnect(socket);
        }
      }),
    );
    if (!stopped) timer = setTimeout(() => void maintain(), 1000).unref();
  }
  let timer = setTimeout(() => void maintain(), 1000).unref();

  const upgrade: ServerUpgrade = (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    const refuse = (status: string) =>
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () =>
        socket.destroy(),
      );
    // Only accept the exact local route and protocol. The URL and cookies are never logged.
    const [path, search] = (request.url ?? "").split("?", 2);
    const query = new URLSearchParams(search);
    const ticket = query.get("ticket");
    if (
      path !== "/" ||
      query.size !== 2 ||
      query.get("v") !== "1" ||
      ticket === null ||
      !/^[A-Za-z0-9_-]{43}$/.test(ticket)
    ) {
      return void refuse("400 Bad Request");
    }
    if (request.headers.origin !== origin) return void refuse("403 Forbidden");
    const id = tickets.verify(ticket);
    const prefix = `${cookieName}=`;
    const cookies = (request.headers.cookie ?? "").split(";").map((part) => part.trim());
    const sessionCookies = cookies.filter((part) => part.startsWith(prefix));
    const secret =
      sessionCookies.length === 1 ? sessionCookies[0]?.slice(prefix.length) : undefined;
    if (id === null || secret === undefined || identity.sessionKey(secret) !== id) {
      return void refuse("401 Unauthorized");
    }
    if (stopped || pending.size + connections.size >= MAX_CONNECTIONS) {
      return void refuse("503 Service Unavailable");
    }

    pending.add(socket);
    socket.pause();
    void readSession(id)
      .then((session) => {
        if (socket.destroyed) return;
        const binding = session === null ? null : bindingFor(session);
        if (
          stopped ||
          session === null ||
          binding === null ||
          session.expiresAt.getTime() <= Date.now() ||
          tickets.verify(ticket, binding) !== id
        ) {
          refuse("401 Unauthorized");
          return;
        }
        ws.handleUpgrade(request, socket, head, (client) => {
          // One connection for each login: the newest one wins, so a reload is never refused.
          for (const [older, connection] of connections)
            if (connection.id === id) disconnect(older);
          connections.set(client, {
            id,
            binding,
            expiresAt: session.expiresAt.getTime(),
            lastSent: Date.now(),
          });
          client.on("close", () => connections.delete(client));
          client.on("error", () => {
            disconnect(client);
          });
          client.on("message", () => {
            disconnect(client);
          });
          socket.resume();
        });
      })
      .catch(() => socket.destroy())
      .finally(() => pending.delete(socket));
  };

  return {
    attach: (http: Server): void => {
      server = http;
      http.on("upgrade", upgrade);
    },
    issue(session: SocketSession): EventStream | null {
      const address = server?.address();
      if (stopped || address == null || typeof address === "string") return null;
      const ticket = tickets.issue(session.id, session.expiresAt.getTime(), bindingFor(session));
      if (ticket === null) return null;
      const url = new URL("/", origin);
      // A TLS reverse proxy exposes both transports at the configured public origin.
      if (!secureCookies) url.port = String(address.port);
      url.protocol = secureCookies ? "wss:" : "ws:";
      url.search = new URLSearchParams({ v: "1", ticket: ticket.value }).toString();
      return {
        url: url.href,
        expiresAt: new Date(ticket.expiresAt).toISOString(),
      };
    },
    invalidate(id: string): void {
      tickets.invalidate(id);
      for (const [socket, connection] of connections) {
        if (connection.id === id) disconnect(socket);
      }
    },
    publish(at: Date, { killmail, names, tickers }: NamedKillmail, replay = false): void {
      if (connections.size === 0) return;
      const envelope = {
        v: 1,
        type: "killmail.observed",
        id: randomUUID(),
        at: at.toISOString(),
        ...(replay ? { replay: true } : {}),
      };
      let message = JSON.stringify({ ...envelope, killmails: [killmail], names, tickers });
      if (Buffer.byteLength(message) > MAX_MESSAGE_BYTES) {
        const { id, sequence, systemId, occurredAt, cursor } = killmail;
        message = JSON.stringify({
          ...envelope,
          killmails: [],
          omitted: [
            { id, sequence, systemId, occurredAt, ...(cursor === undefined ? {} : { cursor }) },
          ],
          names: {},
          tickers: {},
        });
      }
      const now = Date.now();
      for (const [socket, connection] of connections) {
        if (connection.expiresAt <= now || socket.bufferedAmount > MAX_MESSAGE_BYTES) {
          disconnect(socket);
        } else if (socket.readyState === WebSocket.OPEN) {
          socket.send(message);
          connection.lastSent = now;
        }
      }
    },
    close(): void {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      server?.off("upgrade", upgrade);
      for (const socket of pending) socket.destroy();
      for (const socket of connections.keys()) disconnect(socket);
      tickets.clear();
      ws.close();
    },
  };
}

type ServerUpgrade = (
  request: import("node:http").IncomingMessage,
  socket: import("node:stream").Duplex,
  head: Buffer,
) => void;
