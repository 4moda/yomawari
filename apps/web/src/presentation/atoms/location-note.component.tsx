import { AUTH_LOGIN_PATH } from "@yomawari/shared/auth";
import { useTranslation } from "react-i18next";
import styles from "./location-note.module.scss";

interface LocationNoteProps {
  /**
   * `scopeMissing`: the login did not grant the location. `offMap`: the character is in a system
   * the universe map does not draw, named `system` if the universe file knows it.
   */
  note: { kind: "scopeMissing" } | { kind: "offMap"; system: string | null };
}

/** A quiet line over the map's bottom left corner about why there is no "you are here" marker. */
export function LocationNote({ note }: LocationNoteProps) {
  const { t } = useTranslation();

  return (
    <p className={styles.note} role="status">
      {note.kind === "scopeMissing" ? (
        <>
          {t("location.scopeMissing")}{" "}
          <a className={styles.link} href={AUTH_LOGIN_PATH}>
            {t("location.logInAgain")}
          </a>
        </>
      ) : note.system === null ? (
        t("location.offMapUnknown")
      ) : (
        t("location.offMap", { system: note.system })
      )}
    </p>
  );
}
