import { useEffect, useState } from "react";
import type { UniverseFile } from "@yomawari/shared/universe";
import type { UniverseSource } from "../../application/universe-source.port";
import { useUniverseSource } from "../providers/universe-source.provider";

export type UniverseState =
  | { readonly status: "loading" }
  | { readonly status: "ok"; readonly value: UniverseFile }
  | { readonly status: "error" };

// One load per source for the whole session, shared by every component that asks.
// A failure is kept too; reloading the page tries again.
const loads = new WeakMap<UniverseSource, Promise<UniverseFile>>();

function loadOnce(source: UniverseSource): Promise<UniverseFile> {
  let load = loads.get(source);
  if (load === undefined) {
    load = source.load();
    loads.set(source, load);
  }
  return load;
}

/** The universe file from the UniverseSourceProvider, loaded once and then kept. */
export function useUniverse(): UniverseState {
  const source = useUniverseSource();
  const [state, setState] = useState<UniverseState>({ status: "loading" });

  useEffect(() => {
    let current = true;
    loadOnce(source).then(
      (value) => {
        if (current) setState({ status: "ok", value });
      },
      () => {
        if (current) setState({ status: "error" });
      },
    );
    return () => {
      current = false;
    };
  }, [source]);

  return state;
}
