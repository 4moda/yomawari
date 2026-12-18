import type { SettingsDto } from "@yomawari/shared/settings";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSettingsApi } from "../providers/settings-api.provider";

type Status = "loading" | "ready" | "saving" | "saved" | "unconfirmed" | "unavailable";

/** An isolated preview of the persisted alertSound preference, not a live alert control. */
export function SharedSettingsPreview({ characterId }: { readonly characterId: number }) {
  const { t } = useTranslation();
  const title = useId();
  const api = useSettingsApi();
  const [saved, setSaved] = useState<SettingsDto | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const mounted = useRef(false);
  const pending = useRef(false);

  useEffect(() => {
    let current = true;
    mounted.current = true;
    void api
      .get(characterId)
      .catch(() => null)
      .then((result) => {
        if (!current) return;
        setSaved(result?.kind === "ok" ? result.value : null);
        setStatus(result?.kind === "ok" ? "ready" : "unavailable");
      });
    return () => {
      current = false;
      mounted.current = false;
    };
  }, [api, characterId]);

  const isMounted = () => mounted.current;

  async function save(alertSound: boolean) {
    if (saved === null || pending.current || alertSound === saved.alertSound) return;
    pending.current = true;
    setStatus("saving");
    try {
      // Save a verified full DTO; do not optimistically mutate the displayed preference.
      const result = await api.update(characterId, { ...saved, alertSound }).catch(() => null);
      if (!isMounted()) return;
      if (result?.kind === "ok") {
        setSaved(result.value);
        setStatus("saved");
        return;
      }
      setSaved(null);
      const current = await api.get(characterId).catch(() => null);
      if (!isMounted()) return;
      setSaved(current?.kind === "ok" ? current.value : null);
      setStatus(current?.kind === "ok" ? "unconfirmed" : "unavailable");
    } finally {
      pending.current = false;
    }
  }

  return (
    <section aria-labelledby={title}>
      <h2 id={title}>{t("auth.sharedSettingsTitle")}</h2>
      <p>{t("auth.sharedSettingsHelp")}</p>
      {saved !== null && (
        <label>
          <input
            type="checkbox"
            checked={saved.alertSound}
            disabled={status === "saving"}
            onChange={(event) => void save(event.currentTarget.checked)}
          />
          {t("auth.savedAlertSound")}
        </label>
      )}
      <p role="status">
        {status === "loading" && t("auth.preferenceWaiting")}
        {status === "saving" && t("auth.preferenceSaving")}
        {status === "saved" && t("auth.preferenceSaved")}
        {status === "unconfirmed" && t("auth.preferenceUnconfirmed")}
        {status === "unavailable" && t("auth.preferenceUnavailable")}
      </p>
    </section>
  );
}
