/** CCP's image server: a character's portrait, `size` pixels square (a power of 2, 32 to 1024). */
export function characterPortraitUrl(characterId: number, size: number): string {
  return `https://images.evetech.net/characters/${String(characterId)}/portrait?size=${String(size)}`;
}

/** CCP's image server: an alliance's logo, `size` pixels square (a power of 2, 32 to 1024). */
export function allianceLogoUrl(allianceId: number, size: number): string {
  return `https://images.evetech.net/alliances/${String(allianceId)}/logo?size=${String(size)}`;
}

/** CCP's image server: a corporation's logo, `size` pixels square (a power of 2, 32 to 1024). */
export function corporationLogoUrl(corporationId: number, size: number): string {
  return `https://images.evetech.net/corporations/${String(corporationId)}/logo?size=${String(size)}`;
}

/** CCP's image server: a ship type's picture, `size` pixels square (a power of 2, 32 to 1024). */
export function shipImageUrl(shipTypeId: number, size: number): string {
  return `https://images.evetech.net/types/${String(shipTypeId)}/render?size=${String(size)}`;
}
