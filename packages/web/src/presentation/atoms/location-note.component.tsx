import { useTranslation } from "react-i18next";
import styles from "./location-note.module.scss";

interface LocationNoteProps {
  /**
   * `offMap`: the character is in a system the universe map does not draw, named `system` if the
   * universe file knows it.
   * `contactsMissing`: the reports cannot tell the friends apart.
   */
  note: { kind: "offMap"; system: string | null } | { kind: "contactsMissing" };
}

/** A quiet line over the map's bottom left corner about something the map cannot show as usual. */
export function LocationNote({ note }: LocationNoteProps) {
  const { t } = useTranslation();

  return (
    <p className={styles.note} role="status">
      {note.kind === "contactsMissing"
        ? t("report.contactsMissing")
        : note.system === null
          ? t("location.offMapUnknown")
          : t("location.offMap", { system: note.system })}
    </p>
  );
}
