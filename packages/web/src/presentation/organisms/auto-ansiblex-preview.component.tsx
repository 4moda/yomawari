import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { AutoAnsiblexStatus } from "../hooks/use-auto-ansiblex.hook";

const formatSuccess = new Intl.DateTimeFormat(undefined, {
  dateStyle: "short",
  timeStyle: "short",
});

export function AutoAnsiblexPreview({ status }: { readonly status: AutoAnsiblexStatus }) {
  const { t } = useTranslation();
  const heading = useId();
  return (
    <section aria-labelledby={heading}>
      <h2 id={heading}>{t("auth.autoAnsiblexTitle")}</h2>
      <p>{t("auth.autoAnsiblexHelp")}</p>
      {status === "checking" ? (
        <p role="status">{t("auth.autoAnsiblexChecking")}</p>
      ) : status === "unavailable" ? (
        <p role="status">{t("auth.autoAnsiblexUnavailable")}</p>
      ) : (
        <ul>
          {status.characters.map(({ characterId, characterName, scopeAvailable, lastVerified }) => (
            <li key={characterId}>
              <strong>{characterName ?? t("auth.unnamedCharacter", { id: characterId })}</strong>
              {" · "}
              {t(
                scopeAvailable
                  ? "auth.autoAnsiblexScopeAvailable"
                  : "auth.autoAnsiblexScopeMissing",
              )}
              {" · "}
              {lastVerified === null ? (
                t("auth.autoAnsiblexNever")
              ) : (
                <>
                  {t("auth.autoAnsiblexVerifiedCount", { count: lastVerified.bridgeCount })}
                  {" · "}
                  <time dateTime={lastVerified.at}>
                    {formatSuccess.format(new Date(lastVerified.at))}
                  </time>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
