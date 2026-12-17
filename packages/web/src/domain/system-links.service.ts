/** zKillboard's page of a solar system. */
export function zkillboardSystemUrl(systemId: number): string {
  return `https://zkillboard.com/system/${String(systemId)}/`;
}

/** Dotlan's page of a solar system: it writes the spaces of a name as underscores. */
export function dotlanSystemUrl(systemName: string): string {
  const name = encodeURIComponent(systemName.replaceAll(" ", "_"));
  return `https://evemaps.dotlan.net/system/${name}`;
}
