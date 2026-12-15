import { serve } from "@hono/node-server";
import { fileURLToPath } from "node:url";
import { type EveSso } from "../src/application/identity/eve-sso.port";
import { createAppFromContainer, createContainer } from "../src/composition-root";
import { registerMemoryStorage } from "../src/composition/memory.registry";
import { UniverseFileRepository } from "../src/infrastructure/cartography/universe-file.repository";
import { ShipNameFileRepository } from "../src/infrastructure/intel/ship-name-file.repository";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";

// The actual login and callback validate state and set the session cookie. The fake provider
// redirects straight to the callback, and is only wired into this Playwright entry point.
const webUrl = process.env["YOMAWARI_E2E_WEB_URL"] ?? "http://localhost:4173";
const callbackUrl = new URL("/api/auth/callback?code=test&state=test-state", webUrl);
const sso: EveSso = {
  startLogin: () => ({ url: callbackUrl.href, state: "test-state", codeVerifier: "test-verifier" }),
  exchangeCode(code, verifier) {
    if (code !== "test" || verifier !== "test-verifier") {
      return Promise.reject(new Error("Invalid fake SSO grant"));
    }
    return Promise.resolve({
      characterId: toCharacterId(90000001),
      characterName: "Test Pilot",
      scopes: [],
      refreshToken: null,
    });
  },
  refresh: () => Promise.reject(new Error("The fake provider does not issue refresh tokens")),
  revoke: () => Promise.resolve(),
};

const data = new URL("../../../data/", import.meta.url);
const [map, { ships }] = await Promise.all([
  new UniverseFileRepository(fileURLToPath(new URL("universe.json", data))).load(),
  new ShipNameFileRepository(fileURLToPath(new URL("ships.json", data))).load(),
]);
const options = { registerStorage: registerMemoryStorage, sso, webUrl, secureCookies: false };
const app = createAppFromContainer(createContainer(map, options, ships), options);
serve({ fetch: app.fetch, port: Number(process.env["PORT"] ?? 3100), hostname: "127.0.0.1" });
