import { useTranslation } from "react-i18next";
import type { ReportShip } from "../../domain/report.value";
import { shipClass } from "../../domain/ship-class.service";
import { ShipClassIcon } from "../atoms/ship-class-icon.component";
import styles from "./pilot-row.module.scss";

/** A number of one ship with nobody to name: an empty portrait and logo, then "Hurricane ×3". */
export function ShipRow({ ship, count }: { ship: ReportShip; count: number }) {
  const { t } = useTranslation();

  return (
    <li className={styles.row}>
      <span className={styles.empty} />
      <span className={styles.empty} />
      <span className={styles.ship}>
        <ShipClassIcon shipClass={shipClass(ship.shipGroupId, ship.shipTypeId)} />
        {t("report.shipCount", { ship: ship.shipName ?? t("report.unknownShip"), count })}
      </span>
    </li>
  );
}
