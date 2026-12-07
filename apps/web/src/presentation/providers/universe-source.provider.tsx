import { createContext, useContext, type ReactNode } from "react";
import type { UniverseSource } from "../../application/universe-source.port";

const UniverseSourceContext = createContext<UniverseSource | null>(null);

/** Gives every component below it the universe source. main.tsx passes the HTTP client; specs a fake. */
export function UniverseSourceProvider({
  source,
  children,
}: {
  source: UniverseSource;
  children: ReactNode;
}) {
  return <UniverseSourceContext value={source}>{children}</UniverseSourceContext>;
}

/** The universe source from the nearest UniverseSourceProvider. Throws without one. */
export function useUniverseSource(): UniverseSource {
  const source = useContext(UniverseSourceContext);
  if (source === null) throw new Error("useUniverseSource needs a UniverseSourceProvider above it");
  return source;
}
