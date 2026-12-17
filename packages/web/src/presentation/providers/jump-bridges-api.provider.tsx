import { createContext, useContext, type ReactNode } from "react";
import type { JumpBridgesApi } from "../../application/jump-bridges-api.port";

const JumpBridgesApiContext = createContext<JumpBridgesApi | null>(null);

/** Gives every component below it the jump bridges API. main.tsx passes the HTTP client; specs a fake. */
export function JumpBridgesApiProvider({
  api,
  children,
}: {
  api: JumpBridgesApi;
  children: ReactNode;
}) {
  return <JumpBridgesApiContext value={api}>{children}</JumpBridgesApiContext>;
}

/** The jump bridges API from the nearest JumpBridgesApiProvider. Throws without one. */
export function useJumpBridgesApi(): JumpBridgesApi {
  const api = useContext(JumpBridgesApiContext);
  if (api === null) throw new Error("useJumpBridgesApi needs a JumpBridgesApiProvider above it");
  return api;
}
