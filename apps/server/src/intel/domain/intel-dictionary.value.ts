import type { SystemId } from "../../shared-kernel/system-id.value";

/** Looks up the words of a line. A phrase is one or more words joined by one space. */
export interface IntelDictionary {
  systemId(phrase: string): SystemId | undefined;
  shipTypeId(phrase: string): number | undefined;
}

/** Short names pilots type, to the SDE English name. */
const SHIP_ALIASES: Readonly<Record<string, string>> = {
  cane: "Hurricane",
  cerb: "Cerberus",
  domi: "Dominix",
  harb: "Harbinger",
  kiki: "Kikimora",
  mael: "Maelstrom",
  nado: "Tornado",
  proph: "Prophecy",
  retri: "Retribution",
  scimi: "Scimitar",
  vni: "Vexor Navy Issue",
};

interface Named {
  readonly id: number;
  readonly names: readonly (string | undefined)[];
}

/**
 * Case is ignored. A ship is also found by a short name, its plural ("lokis") and, for a Chinese
 * name, without the trailing "级". A full name always wins over these.
 */
export function createIntelDictionary(
  systems: readonly { readonly id: SystemId; readonly name: string }[],
  ships: readonly Named[],
): IntelDictionary {
  const systemIds = new Map(systems.map((s) => [s.name.toLowerCase(), s.id]));
  const shipIds = new Map<string, number>();
  for (const { id, names } of ships) {
    for (const name of names) if (name) shipIds.set(name.toLowerCase(), id);
  }
  const addShort = (short: string, id: number) => {
    if (!shipIds.has(short)) shipIds.set(short, id);
  };
  for (const [name, id] of [...shipIds]) {
    if (name.endsWith("级")) addShort(name.slice(0, -1), id);
  }
  for (const [alias, name] of Object.entries(SHIP_ALIASES)) {
    const id = shipIds.get(name.toLowerCase());
    if (id !== undefined) addShort(alias, id);
  }
  return {
    systemId: (phrase) => systemIds.get(phrase.toLowerCase()),
    shipTypeId: (phrase) => {
      const key = phrase.toLowerCase();
      return shipIds.get(key) ?? (key.endsWith("s") ? shipIds.get(key.slice(0, -1)) : undefined);
    },
  };
}
