import type { SystemId } from "../../shared-kernel/system-id.value";
import type { IntelDictionary } from "./intel-dictionary.value";
import {
  boundReport,
  REPORT_SHIPS_MAX,
  type IntelLine,
  type IntelMessage,
  type IntelNote,
  type IntelStatus,
} from "./intel-report.value";

// The rules are in docs/domain/intel-grammar.md.

/** The longest system or ship name, in words. */
const MAX_DICTIONARY_WORDS = 5;
/** A character name has at most three words. */
const MAX_NAME_WORDS = 3;
const MIN_NAME_LENGTH = 3;

const SYSTEM_SPEAKER = /^EVE ?(System|システム|系统)$/i;
/** "status" asks for one, with or without a question mark. */
const QUESTION = /[?？]\s*$|\bstatus\b/i;
const KILL_SHARE = /(Kill|击杀|Победа)\s*[:：]/i;
const URL = /https?:\/\/\S+/gi;
/**
 * "not clr yet", "isnt clear", "not sure if clear": the opposite of a "clr", so the status word is
 * taken out with the denial.
 */
const NOT_CLEAR =
  /\b(not|no|nt|never|isn['’]?t|ain['’]?t)(\s+(yet|quite|fully|all|completely|entirely|totally|100%|sure|if|it['’]?s))*\s+(clr|clear)\b/gi;
/** Probes being scanned with, not the frigate called Probe. */
const SCANNER_PROBES = /\b(sisters )?((combat|core)( scanner)?|scanner) probes?\b/gi;
/** Characters that no character name has, so they end a segment like two spaces do. "*" marks a link. */
const SEGMENT_BREAK = /\s{2,}|[*,，、/()（）=|]|\t/;

// Maps, so that a word like "constructor" is not found on an object's prototype.
const STATUS_WORDS: ReadonlyMap<string, IntelStatus> = new Map([
  ["clr", "clear"],
  ["clear", "clear"],
  ["nv", "notVisible"],
]);

const NOTE_WORDS: ReadonlyMap<string, readonly IntelNote[]> = new Map<string, readonly IntelNote[]>(
  [
    ["gate", ["gate"]],
    ["camp", ["camp"]],
    ["camped", ["camp"]],
    ["camping", ["camp"]],
    ["gatecamp", ["gate", "camp"]],
    ["gatecamping", ["gate", "camp"]],
    ["bubble", ["bubble"]],
    ["bubbles", ["bubble"]],
    ["bubbled", ["bubble"]],
    ["cyno", ["cyno"]],
    ["ess", ["ess"]],
    ["spike", ["spike"]],
    ["docked", ["docked"]],
    ["dscan", ["dscan"]],
  ],
);

/**
 * Words of intel talk that are also character names. No pilot either, but unlike the words below
 * they may say where a "clr" is meant ("home clr"), so they keep a "clr" without a system from
 * clearing the speaker's last one.
 */
const INTEL_WORDS = new Set(
  "again anom cloaky fast home hostile hostiles interceptor moving station sun undock".split(" "),
);

/** Everyday words that are also character names. They are never taken as a pilot on their own. */
const COMMON_WORDS = new Set([
  ...INTEL_WORDS,
  ...(
    "a all also an and ansiblex are as at back be been blue bookmark bookmarked but by can care cloaked " +
    "coming dead did do down fleet for from gang gates go going gone got has have he help here " +
    "his hole i in inside into is it jump jumped jumping just killed left local look looks many " +
    "maybe me might more my neut neuts new no not now of off on one only or other out over pod " +
    "podded possible pls please probably red reds rolled rolling same scan see she ship ships " +
    "show sig sorry still system that the their them then there they thera this to tried up " +
    "warp warped was we well went were wh will with wormhole you your"
  ).split(" "),
]);

type Token =
  | { readonly kind: "system"; readonly id: SystemId }
  | { readonly kind: "ship"; readonly typeId: number }
  | { readonly kind: "pilot"; readonly name: string }
  | { readonly kind: "count"; readonly count: number; readonly times: boolean }
  | { readonly kind: "status"; readonly status: IntelStatus }
  /** Any other word, lower case. */
  | { readonly kind: "word"; readonly word: string };

/**
 * Reads a line of intel. Character names cannot be told from other words by the line alone, so
 * the caller first asks `nameCandidates` what to look up, and then gives `interpret` the ones
 * that are names (lower case).
 */
export class IntelInterpreter {
  constructor(private readonly dictionary: IntelDictionary) {}

  /** The phrases of the line that may be character names, as written, without repeats. */
  nameCandidates(message: IntelMessage): string[] {
    if (skipReason(message) !== null) return [];
    const candidates = new Map<string, string>();
    for (const words of segments(message.text)) {
      for (let start = 0; start < words.length; start++) {
        for (let end = start + 1; end <= words.length && end - start <= MAX_NAME_WORDS; end++) {
          const part = words.slice(start, end);
          const whole = part.length === words.length;
          const phrase = part.join(" ");
          if (this.mayBeName(phrase, part, whole)) candidates.set(phrase.toLowerCase(), phrase);
        }
      }
    }
    return [...candidates.values()];
  }

  interpret(message: IntelMessage, knownNames: ReadonlySet<string>): IntelLine {
    const skip = skipReason(message);
    if (skip !== null) return { kind: skip };

    const tokens = segments(message.text).flatMap((words) => this.tokens(words, knownNames));
    const { systemId, gateSystemId } = location(tokens);
    const pilots: string[] = [];
    const shipTypeIds: number[] = [];
    const notes = new Set<IntelNote>();
    let status: IntelStatus = "sighting";
    let count: number | null = null;
    for (const [i, token] of tokens.entries()) {
      if (token.kind === "pilot") pilots.push(token.name);
      else if (token.kind === "ship") shipTypeIds.push(token.typeId);
      else if (token.kind === "word")
        NOTE_WORDS.get(token.word)?.forEach((note) => notes.add(note));
      else if (token.kind === "status") {
        // "clr" wins over "nv" in the same line.
        if (status !== "clear") status = token.status;
      } else if (token.kind === "count") {
        // "Loki x3" and "3x Loki" are three Lokis; any other number counts people.
        const before = tokens[i - 1];
        const after = tokens[i + 1];
        const ship = before?.kind === "ship" ? before : after?.kind === "ship" ? after : undefined;
        if (token.times && ship) {
          // The ship itself is already one of them.
          for (let n = 1; n < token.count && shipTypeIds.length < REPORT_SHIPS_MAX; n++) {
            shipTypeIds.push(ship.typeId);
          }
        } else count = (count ?? 0) + token.count;
      }
    }

    // A "clr" without a system clears the speaker's last one, so a line with a name or a word that
    // is not understood ("AB clr": a shortened system, which may also be a character's name) must
    // not: a false "clear" is the unsafe mistake.
    const unread = (token: Token) =>
      token.kind === "pilot" ||
      (token.kind === "word" && (!COMMON_WORDS.has(token.word) || INTEL_WORDS.has(token.word)));
    if (systemId === null && status === "clear" && tokens.some(unread)) return { kind: "chat" };

    const empty =
      systemId === null &&
      pilots.length === 0 &&
      shipTypeIds.length === 0 &&
      count === null &&
      status === "sighting";
    if (empty) return { kind: "chat" };
    return {
      kind: "report",
      report: boundReport({
        time: message.time,
        systemId,
        gateSystemId,
        status,
        pilots,
        shipTypeIds,
        count,
        notes: [...notes],
      }),
    };
  }

  /**
   * A whole segment is looked up first, so that a word inside a name is not taken for a system or
   * a ship. Otherwise the longest known phrase is taken from the left.
   */
  private tokens(words: readonly string[], knownNames: ReadonlySet<string>): Token[] {
    const whole = this.known(words.join(" "), words.length, knownNames);
    if (whole !== undefined) return [whole];
    const tokens: Token[] = [];
    let start = 0;
    while (start < words.length) {
      let length = Math.min(MAX_DICTIONARY_WORDS, words.length - start);
      let token: Token | undefined;
      for (; length > 0 && token === undefined; length--) {
        token = this.known(words.slice(start, start + length).join(" "), length, knownNames);
      }
      tokens.push(token ?? { kind: "word", word: (words[start] ?? "").toLowerCase() });
      start += token === undefined ? 1 : length + 1;
    }
    return tokens;
  }

  private known(
    phrase: string,
    length: number,
    knownNames: ReadonlySet<string>,
  ): Token | undefined {
    const lower = phrase.toLowerCase();
    const status = STATUS_WORDS.get(lower);
    if (status !== undefined) return { kind: "status", status };
    const count = readCount(lower);
    if (count !== undefined) return count;
    const systemId = this.dictionary.systemId(phrase);
    if (systemId !== undefined) return { kind: "system", id: systemId };
    if (NOTE_WORDS.has(lower) || COMMON_WORDS.has(lower)) return undefined;
    const typeId = this.dictionary.shipTypeId(phrase);
    if (typeId !== undefined) return { kind: "ship", typeId };
    if (length <= MAX_NAME_WORDS && knownNames.has(lower)) return { kind: "pilot", name: phrase };
    return undefined;
  }

  private mayBeName(phrase: string, words: readonly string[], whole: boolean): boolean {
    if (phrase.length < MIN_NAME_LENGTH || words.length > MAX_NAME_WORDS) return false;
    const lower = words.map((word) => word.toLowerCase());
    if (lower.some((word) => STATUS_WORDS.has(word) || readCount(word))) return false;
    // "on AB-123 gate" and the like: nothing in it can be a name.
    const nameless = (word: string) =>
      word.length < 2 ||
      COMMON_WORDS.has(word) ||
      NOTE_WORDS.has(word) ||
      this.dictionary.systemId(word) !== undefined;
    if (lower.every(nameless)) return false;
    if (this.dictionary.systemId(phrase) !== undefined) return false;
    if (this.dictionary.shipTypeId(phrase) !== undefined) return false;
    // A phrase with a system in it is the system and something else. A whole segment may still
    // be a name with a word like "Jita" in it, but hardly one with a null-sec code.
    return words.every(
      (word) => this.dictionary.systemId(word) === undefined || (whole && !word.includes("-")),
    );
  }
}

function skipReason({ speaker, text }: IntelMessage): "system" | "killmail" | "question" | null {
  if (SYSTEM_SPEAKER.test(speaker)) return "system";
  if (KILL_SHARE.test(text)) return "killmail";
  return QUESTION.test(text.replace(URL, "").trim()) ? "question" : null;
}

/** The words of each segment of the line, with URLs left out. */
function segments(text: string): string[][] {
  return (
    text
      .replace(URL, "  ")
      .replace(SCANNER_PROBES, "  ")
      .replace(NOT_CLEAR, "  ")
      .replace(/\bn\/v\b|\bno[ -]?vis(ual)?\b/gi, "nv")
      // "x 12", "+ 5" and "8 +" are one word; "name+3" is two.
      .replace(/(^|\s)([x×+])\s+(\d)/gi, "$1$2$3")
      .replace(/(\d) \+(?=\s|$)/g, "$1+")
      .replace(/(\S)(\+\d)/g, "$1 $2")
      .split(SEGMENT_BREAK)
      .map((segment) =>
        segment
          .split(" ")
          // "^+20", "+crow" and "clr." lose the marks around them.
          .map((word) => word.replace(/^(?:[.^>~"“]|\+(?![\d~]))+|[.!?？;:："”…]+$/g, ""))
          // Arrows and the like are not words.
          .filter((word) => /[\p{L}\p{N}]/u.test(word)),
      )
      .filter((words) => words.length > 0)
  );
}

function readCount(word: string): Token | undefined {
  const match = /^(?:\+~?(\d{1,3})\+?|(\d{1,3})\+|[x×](\d{1,3})|(\d{1,3})[x×])$/.exec(word);
  if (!match) return undefined;
  const [, plus, orMore, times, timesAfter] = match;
  const count = Number(plus ?? orMore ?? times ?? timesAfter);
  return { kind: "count", count, times: times !== undefined || timesAfter !== undefined };
}

/**
 * The first system is where the enemy is. A system followed by "gate" names the gate instead,
 * when it comes after "on" or "to" or the line has another system.
 */
function location(tokens: readonly Token[]) {
  const systems = tokens.flatMap((token, i) => (token.kind === "system" ? [{ ...token, i }] : []));
  const isWord = (i: number, ...words: string[]) => {
    const token = tokens[i];
    return token?.kind === "word" && words.includes(token.word);
  };
  const gate = systems.find(
    (s) => isWord(s.i + 1, "gate") && (systems.length > 1 || isWord(s.i - 1, "on", "to")),
  );
  return {
    systemId: systems.find((s) => s !== gate)?.id ?? null,
    gateSystemId: gate?.id ?? null,
  };
}
