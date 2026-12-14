// What an EVE character name may be: 3 to 37 ASCII letters, digits, spaces, apostrophes, hyphens.
const CHARACTER_NAME = /^[A-Za-z0-9 '-]{3,37}$/;

/**
 * Whether pasted text reads like a copy of the Local member list (one name per line), so that a
 * password, a chat line or an address pasted by mistake is not sent anywhere. Every non-blank line
 * must be a possible name. A lone word is not taken, as it may be anything: a list of one needs a
 * space in the name (the import button takes any).
 */
export function looksLikeLocalList(text: string): boolean {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (!lines.every((line) => CHARACTER_NAME.test(line))) return false;
  return lines.length > 1 || (lines[0]?.includes(" ") ?? false);
}
