import { log, withGatewayRequest } from "../utils/logger";
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** API Gateway v1 may represent the same header/parameter twice; accept only a single consistent value. */
function field(simple: unknown, multi: unknown, key: string, header = false): string | undefined {
  if ((simple != null && !object(simple)) || (multi != null && !object(multi))) return undefined;
  const matches = (name: string) => (header ? name.toLowerCase() : name) === key;
  const entries = (v: unknown) =>
    object(v) ? Object.entries(v).filter(([name]) => matches(name)) : [];
  const first = entries(simple),
    all = entries(multi);
  if (first.length > 1 || all.length > 1) return undefined;
  const one = first[0]?.[1];
  if (first.length && typeof one !== "string") return undefined;
  if (!all.length) return typeof one === "string" ? one : undefined;
  const many = all[0]?.[1];
  if (
    !Array.isArray(many) ||
    many.length !== 1 ||
    typeof many[0] !== "string" ||
    (first.length && many[0] !== one)
  )
    return undefined;
  return many[0];
}
interface SocketSession {
  id: string;
  characterId: number;
  createdAt: Date;
  expiresAt: Date;
  binding: string;
}
interface ConnectionRecord {
  id: string;
  session: string;
  binding: string;
  expiresAt: number;
  version: number;
}
interface Admission {
  origin: string;
  signerPrefix: string;
  sessionKey: (secret: string) => string;
  prove: (supplied: string) => Promise<boolean>;
  session: (id: string) => Promise<{ session: SocketSession; version: number } | null>;
  connect: (record: ConnectionRecord, now: number) => Promise<void>;
  disconnect: (id: string) => Promise<void>;
  /** Closes the other connections of the session. Never rejects. */
  closeOthers: (apiId: string, session: string, id: string) => Promise<void>;
  now: () => number;
}
const deny = { statusCode: 403, body: "Forbidden" };
export function createWebSocketHandler(deps: Admission) {
  return (raw: unknown) =>
    withGatewayRequest(raw, async () => {
      let stage = "admission";
      try {
        if (!object(raw) || !object(raw.requestContext)) return deny;
        const {
          headers,
          multiValueHeaders,
          queryStringParameters,
          multiValueQueryStringParameters,
        } = raw;
        const ctx = raw.requestContext;
        if (
          ctx.stage !== "ws" ||
          typeof ctx.connectionId !== "string" ||
          !/^[A-Za-z0-9_=-]{1,128}$/.test(ctx.connectionId)
        )
          return deny;
        if (ctx.eventType === "DISCONNECT" && ctx.routeKey === "$disconnect") {
          // Invoked only by the gateway's scoped lifecycle permission. Cookies need not survive disconnect.
          stage = "disconnect";
          await deps.disconnect(ctx.connectionId);
          log.debug({ event: "websocket_disconnected", status: 200 });
          return { statusCode: 200, body: "" };
        }
        if (ctx.eventType !== "CONNECT" || ctx.routeKey !== "$connect") return deny;
        if (typeof ctx.apiId !== "string" || !/^[a-z0-9]{10}$/.test(ctx.apiId)) return deny;
        const arn = object(ctx.identity) ? ctx.identity.userArn : undefined;
        if (
          typeof arn !== "string" ||
          !arn.startsWith(deps.signerPrefix) ||
          !/^[a-zA-Z0-9_+=,.@-]{2,64}$/.test(arn.slice(deps.signerPrefix.length))
        )
          return deny;
        const h = (k: string) => field(headers, multiValueHeaders, k, true);
        const q = (k: string) => field(queryStringParameters, multiValueQueryStringParameters, k);
        const proof = h("x-yomawari-ws-origin-proof");
        stage = "proof";
        if (h("origin") !== deps.origin || !proof || q("v") !== "1" || !(await deps.prove(proof)))
          return deny;
        const cookies = (h("cookie") ?? "")
          .split(";")
          .map((x) => x.trim())
          .filter((x) => x.startsWith("__Host-yomawari_session="));
        const secret = cookies[0]?.slice("__Host-yomawari_session=".length);
        if (cookies.length !== 1 || !secret || !/^[A-Za-z0-9_-]{43}$/.test(secret)) return deny;
        const id = deps.sessionKey(secret);
        if (q("sessionHash") !== id) return deny;
        stage = "session";
        const found = await deps.session(id);
        const now = deps.now();
        if (
          !found ||
          found.session.id !== id ||
          found.session.createdAt.getTime() > now ||
          found.session.expiresAt.getTime() <= now ||
          q("characterId") !== String(found.session.characterId)
        )
          return deny;
        const binding = found.session.binding;
        if (q("binding") !== binding) return deny;
        stage = "connect";
        await deps.connect(
          {
            id: ctx.connectionId,
            session: id,
            binding,
            version: found.version,
            expiresAt: Math.min(found.session.expiresAt.getTime(), now + 2 * 60 * 60 * 1000),
          },
          now,
        );
        // One connection for each login: the newest one wins, so a reload is never refused.
        stage = "close_others";
        await deps.closeOthers(ctx.apiId, id, ctx.connectionId);
        log.debug({ event: "websocket_connected", status: 200 });
        return { statusCode: 200, body: "" };
      } catch {
        // Do not emit SDK errors, raw handshakes, signed query strings, cookies or session metadata.
        log.error({ event: "websocket_failed", stage, status: 503 });
        return { statusCode: 503, body: "Unavailable" };
      }
    });
}
