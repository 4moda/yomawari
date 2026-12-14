import { describe, expect, it } from "vitest";
import { looksLikeLocalList } from "./local-list.service";

describe("looksLikeLocalList", () => {
  it.each([
    "Pilot Alpha\nPilot Bravo",
    "Pilot Alpha\r\nO'Neil\r\nJean-Luc 2\r\n",
    "\n  Solo \n\nOther\n",
    "Pilot Alpha",
    `Pilot ${"a".repeat(31)}\nBob`,
  ])("takes %j", (text) => {
    expect(looksLikeLocalList(text)).toBe(true);
  });

  it.each([
    "",
    " \n ",
    "Solo", // a lone word may be anything
    "correct-horse-battery",
    "P@ssw0rd!\nPilot Alpha",
    "https://zkillboard.com/character/1/",
    "[ 2026.12.14 08:00:00 ] Pilot Alpha > hostile in Tama",
    "Pilot Alpha\nwatch out, gate camp",
    "Pilot Alpha\nab",
    `Pilot ${"a".repeat(32)}`,
    "こんにちは 世界",
  ])("leaves %j", (text) => {
    expect(looksLikeLocalList(text)).toBe(false);
  });
});
