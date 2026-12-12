/** CCP's image server: a character's portrait, `size` pixels square (a power of 2, 32 to 1024). */
export function characterPortraitUrl(characterId: number, size: number): string {
  return `https://images.evetech.net/characters/${String(characterId)}/portrait?size=${String(size)}`;
}
