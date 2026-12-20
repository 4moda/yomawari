import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useJumpBridgesApi } from "../providers/jump-bridges-api.provider";

type Status = "idle" | "syncedEmpty" | "syncing" | "synced" | "error" | "scopeMissing";

export function AnsiblexSettings({
  characterId,
  onSynced,
}: {
  readonly characterId: number;
  readonly onSynced?: () => void;
}) {
  const api = useJumpBridgesApi();
  const { t } = useTranslation();
  const title = useId();
  const [status, setStatus] = useState<Status>("idle");
  const pending = useRef(false);

  const sync = async () => {
    if (pending.current || api.sync === undefined) return;
    pending.current = true;
    setStatus("syncing");
    try {
      const result = await api.sync(characterId);
      if (result.kind === "ok") {
        onSynced?.();
        setStatus(result.value.bridges.length === 0 ? "syncedEmpty" : "synced");
      } else {
        const scopeMissing = result.reason === "scopeMissing";
        setStatus(scopeMissing ? "scopeMissing" : "error");
      }
    } catch {
      setStatus("error");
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
        disabled={status === "syncing" || api.sync === undefined}
        onClick={() => void sync()}
      >
        {t("settings.ansiblex.sync")}
      </button>
      <p role="status">
        {status === "syncing" && t("settings.ansiblex.syncing")}
        {status === "synced" && t("settings.ansiblex.synced")}
        {status === "syncedEmpty" && t("settings.ansiblex.syncedEmpty")}
        {status === "error" && t("settings.ansiblex.error")}
        {status === "scopeMissing" && <a href={AUTH_LOGIN_PATH}>{t("settings.ansiblex.signIn")}</a>}
      </p>
    </section>
  );
}
