import { useTranslation } from "react-i18next";
import { WarningNote } from "../atoms/warning-note.component";
import { PAGE_HASH } from "../hooks/use-location-hash.hook";
import { useIntelLogs } from "../providers/intel-logs.provider";

interface AlertsOffNoteProps {
  /** The browser refused to read the Local log. */
  readonly permissionDenied: boolean;
  /** With the link or button that fixes it: not in the feed's own window, where neither works. */
  readonly withAction?: boolean;
}

/** Says that no enemy alert can come, why the Local log gives no system, and what to do. */
export function AlertsOffNote({ permissionDenied, withAction = false }: AlertsOffNoteProps) {
  const { t } = useTranslation();
  const { supported, folder, needsPermission, allowReading } = useIntelLogs();

  if (!supported) return <WarningNote>{t("alert.off.unsupported")}</WarningNote>;
  if (folder === null) {
    return (
      <WarningNote>
        {t("alert.off.noFolder")}{" "}
        {withAction && <a href={PAGE_HASH.settings}>{t("alert.off.setUp")}</a>}
      </WarningNote>
    );
  }
  if (needsPermission || permissionDenied) {
    return (
      <WarningNote>
        {t("alert.off.noPermission")}{" "}
        {withAction && (
          <button type="button" onClick={() => void allowReading()}>
            {t("alert.off.allowReading")}
          </button>
        )}
      </WarningNote>
    );
  }
  return <WarningNote>{t("alert.off.noSystem")}</WarningNote>;
}
