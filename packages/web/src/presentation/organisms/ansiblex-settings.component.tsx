import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import type { JumpBridgeDto } from "@yomawari/shared/jump-bridges";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useUniverse } from "../hooks/use-universe.hook";
import { useJumpBridgesApi } from "../providers/jump-bridges-api.provider";

type Status = "idle" | "loading" | "syncing" | "synced" | "error" | "scopeMissing";

export function AnsiblexSettings({
  characterId,
  onSynced,
}: {
  readonly characterId: number;
  readonly onSynced: () => void;
}) {
  const { t } = useTranslation();
  const api = useJumpBridgesApi();
  const universe = useUniverse();
  const title = useId();
  const [bridges, setBridges] = useState<readonly JumpBridgeDto[] | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const pending = useRef(false);
  const mounted = useRef(false);
  const names = useMemo(
    () =>
      new Map(
        universe.status === "ok" ? universe.value.systems.map(({ id, name }) => [id, name]) : [],
      ),
    [universe],
  );

  useEffect(() => {
    mounted.current = true;
    let current = true;
    void api.get(characterId).then(
      (result) => {
        if (!current || pending.current) return;
        if (result.kind === "ok") setBridges(result.value.bridges);
        setStatus(result.kind === "ok" ? "idle" : "error");
      },
      () => {
        if (current && !pending.current) setStatus("error");
      },
    );
    return () => {
      current = false;
      mounted.current = false;
    };
  }, [api, characterId]);

  const sync = async () => {
    if (pending.current || api.sync === undefined) return;
    pending.current = true;
    setStatus("syncing");
    try {
      const result = await api.sync(characterId);
      if (result.kind === "ok") {
        onSynced();
        if (!mounted.current) return;
        setBridges(result.value.bridges);
        setStatus("synced");
      } else if (mounted.current) {
        setStatus(result.reason === "scopeMissing" ? "scopeMissing" : "error");
      }
    } catch {
      if (mounted.current) setStatus("error");
    } finally {
      pending.current = false;
    }
  };

  return (
    <section aria-labelledby={title}>
      <h3 id={title}>{t("settings.ansiblex.title")}</h3>
      <p>{t("settings.ansiblex.help")}</p>
      <button
        type="button"
        disabled={status === "loading" || status === "syncing" || api.sync === undefined}
        onClick={() => void sync()}
      >
        {t("settings.ansiblex.sync")}
      </button>
      <p role="status">
        {status === "loading" && t("settings.ansiblex.loading")}
        {status === "syncing" && t("settings.ansiblex.syncing")}
        {status === "synced" && t("settings.ansiblex.synced")}
        {status === "error" && t("settings.ansiblex.error")}
        {status === "scopeMissing" && <a href={AUTH_LOGIN_PATH}>{t("settings.ansiblex.signIn")}</a>}
      </p>
      {bridges !== null &&
        (bridges.length === 0 ? (
          <p>{t("settings.ansiblex.empty")}</p>
        ) : (
          <ul>
            {bridges.map(({ from, to }) => (
              <li key={`${String(from)}:${String(to)}`}>
                {names.get(from) ?? from} ↔ {names.get(to) ?? to}
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}
