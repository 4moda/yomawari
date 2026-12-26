import { useTranslation } from "react-i18next";
import { FEED_MAX_JUMPS, type FeedFilter } from "../../domain/report-feed.service";
import { Select } from "../atoms/field.component";
import styles from "./report-feed-controls.module.scss";

interface ReportFeedControlsProps {
  filter: FeedFilter;
  onChange: (filter: FeedFilter) => void;
  /** Without a known location there are no jumps to filter or sort by. */
  located: boolean;
  /** Whose jumps can be chosen; with fewer than two there is no choice. */
  characters?: readonly { readonly id: number; readonly name: string }[] | undefined;
}

/** The feed's sort and filters. */
export function ReportFeedControls({
  filter,
  onChange,
  located,
  characters = [],
}: ReportFeedControlsProps) {
  const { t } = useTranslation();

  return (
    <div className={styles.controls}>
      {characters.length > 1 && (
        <Select
          aria-label={t("feed.character.label")}
          value={filter.characterId ?? ""}
          onChange={(event) => {
            const { value } = event.target;
            onChange({ ...filter, characterId: value === "" ? null : Number(value) });
          }}
        >
          <option value="">{t("feed.character.all")}</option>
          {characters.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
      )}
      <Select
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
      </Select>
      <Select
        aria-label={t("feed.kind.label")}
        value={filter.kind}
        onChange={(event) => {
          onChange({ ...filter, kind: event.target.value as FeedFilter["kind"] });
        }}
      >
        <option value="all">{t("feed.kind.all")}</option>
        <option value="killmail">{t("feed.kind.killmail")}</option>
        <option value="intel">{t("feed.kind.intel")}</option>
      </Select>
      <Select
        aria-label={t("feed.jumps.label")}
        value={located ? String(filter.maxJumps ?? "") : ""}
        disabled={!located}
        onChange={(event) => {
          const { value } = event.target;
          onChange({ ...filter, maxJumps: value === "" ? null : Number(value) });
        }}
      >
        <option value="">{t("feed.jumps.any")}</option>
        {FEED_MAX_JUMPS.map((jumps) => (
          <option key={jumps} value={jumps}>
            {t("feed.jumps.within", { count: jumps })}
          </option>
        ))}
      </Select>
    </div>
  );
}
