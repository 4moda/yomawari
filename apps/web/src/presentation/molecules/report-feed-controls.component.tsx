import { useTranslation } from "react-i18next";
import type { FeedFilter } from "../../domain/report-feed.service";
import styles from "./report-feed-controls.module.scss";

/** The choices of the jumps filter; "any" besides them. */
const MAX_JUMPS = [1, 3, 5, 10, 15, 20];

interface ReportFeedControlsProps {
  filter: FeedFilter;
  onChange: (filter: FeedFilter) => void;
  /** Without a known location there are no jumps to filter or sort by. */
  located: boolean;
}

/** The feed's sort and filters. */
export function ReportFeedControls({ filter, onChange, located }: ReportFeedControlsProps) {
  const { t } = useTranslation();

  return (
    <div className={styles.controls}>
      <input
        type="search"
        className={styles.text}
        aria-label={t("feed.search")}
        placeholder={t("feed.search")}
        value={filter.text}
        onChange={(event) => {
          onChange({ ...filter, text: event.target.value });
        }}
      />
      <select
        aria-label={t("feed.sort.label")}
        value={located ? filter.sort : "newest"}
        onChange={(event) => {
          onChange({ ...filter, sort: event.target.value as FeedFilter["sort"] });
        }}
      >
        <option value="newest">{t("feed.sort.newest")}</option>
        <option value="nearest" disabled={!located}>
          {t("feed.sort.nearest")}
        </option>
      </select>
      <select
        aria-label={t("feed.kind.label")}
        value={filter.kind}
        onChange={(event) => {
          onChange({ ...filter, kind: event.target.value as FeedFilter["kind"] });
        }}
      >
        <option value="all">{t("feed.kind.all")}</option>
        <option value="enemies">{t("feed.kind.enemies")}</option>
        <option value="losses">{t("feed.kind.losses")}</option>
      </select>
      <select
        aria-label={t("feed.jumps.label")}
        value={located ? String(filter.maxJumps ?? "") : ""}
        disabled={!located}
        onChange={(event) => {
          const { value } = event.target;
          onChange({ ...filter, maxJumps: value === "" ? null : Number(value) });
        }}
      >
        <option value="">{t("feed.jumps.any")}</option>
        {MAX_JUMPS.map((jumps) => (
          <option key={jumps} value={jumps}>
            {t("feed.jumps.within", { count: jumps })}
          </option>
        ))}
      </select>
    </div>
  );
}
