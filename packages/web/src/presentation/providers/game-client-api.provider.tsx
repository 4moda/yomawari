import { createContext, useContext, type ReactNode } from "react";
import type { GameClientApi } from "../../application/game-client-api.port";

const GameClientApiContext = createContext<GameClientApi | null>(null);

/** Gives every component below it the game client API. main.tsx passes the HTTP client; specs a fake. */
export function GameClientApiProvider({
  api,
  children,
}: {
  api: GameClientApi;
  children: ReactNode;
}) {
  return <GameClientApiContext value={api}>{children}</GameClientApiContext>;
}

/** The game client API from the nearest GameClientApiProvider. Throws without one. */
export function useGameClientApi(): GameClientApi {
  const api = useContext(GameClientApiContext);
  if (api === null) throw new Error("useGameClientApi needs a GameClientApiProvider above it");
  return api;
}
