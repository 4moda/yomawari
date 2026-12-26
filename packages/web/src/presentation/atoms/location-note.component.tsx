import { useTranslation } from "react-i18next";
import styles from "./location-note.module.scss";

interface LocationNoteProps {
  /**
   * `offMap`: the character is in a system the universe map does not draw, named `system` if the
   * universe file knows it. `name` is given while there are several characters.
   * `contactsMissing`: the reports cannot tell the friends apart.
   */
  note:
    | { kind: "offMap"; name?: string | undefined; system: string | null }
    | { kind: "contactsMissing" };
}

/** A quiet line over the map's bottom left corner about something the map cannot show as usual. */
export function LocationNote({ note }: LocationNoteProps) {
  const { t } = useTranslation();
  const text = () => {
    if (note.kind === "contactsMissing") return t("report.contactsMissing");
    const { name, system } = note;
    if (name === undefined) {
      return system === null ? t("location.offMapUnknown") : t("location.offMap", { system });
    }
    return system === null
      ? t("location.offMapUnknownOf", { name })
      : t("location.offMapOf", { name, system });
  };

  return (
    <p className={styles.note} role="status">
      {text()}
    </p>
  );
}
