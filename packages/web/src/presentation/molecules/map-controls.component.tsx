import { Locate, LocateFixed, Maximize, Minus, Plus, RefreshCw, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ButtonGroup } from "../atoms/button-group.component";
import { IconButton } from "../atoms/icon-button.component";

interface MapControlsProps {
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  /** Back to the zoom where the system names show. */
  readonly onReset: () => void;
  readonly onShowAll: () => void;
  /** Whether the map follows the character. */
  readonly following?: boolean | undefined;
  /** Without it there is nobody to follow, and no button. */
  readonly onFollowingChange?: ((following: boolean) => void) | undefined;
  /** In place of the toggle, while there are several characters: a `FollowPicker`. */
  readonly followPicker?: ReactNode;
  /** Asks for the character's location now, instead of at the next poll. */
  readonly onRefreshLocation?: (() => void) | undefined;
}

/**
 * The map's buttons for the zoom, for the keyboard and for those without a wheel, and for the
 * character's location. The labels are the accessible names and, as titles, the tooltips.
 */
export function MapControls({
  onZoomIn,
  onZoomOut,
  onReset,
  onShowAll,
  following = false,
  onFollowingChange,
  followPicker,
  onRefreshLocation,
}: MapControlsProps) {
  const { t } = useTranslation();
  const zoom = [
    { label: t("zoom.in"), Icon: Plus, onClick: onZoomIn },
    { label: t("zoom.out"), Icon: Minus, onClick: onZoomOut },
    { label: t("zoom.reset"), Icon: RotateCcw, onClick: onReset },
    { label: t("zoom.all"), Icon: Maximize, onClick: onShowAll },
  ];
  const FollowIcon = following ? LocateFixed : Locate;

  return (
    <>
      <ButtonGroup label={t("zoom.label")}>
        {zoom.map(({ label, Icon, onClick }) => (
          <IconButton key={label} label={label} title={label} onClick={onClick}>
            <Icon size={18} aria-hidden="true" />
          </IconButton>
        ))}
      </ButtonGroup>
      {followPicker}
      {((followPicker === undefined && onFollowingChange !== undefined) ||
        onRefreshLocation !== undefined) && (
        <ButtonGroup label={t("location.label")}>
          {followPicker === undefined && onFollowingChange !== undefined && (
            // The name stays the same: `aria-pressed` says whether it is on.
            <IconButton
              label={t("location.follow")}
              title={t("location.follow")}
              aria-pressed={following}
              onClick={() => {
                onFollowingChange(!following);
              }}
            >
              <FollowIcon size={18} aria-hidden="true" />
            </IconButton>
          )}
          {onRefreshLocation !== undefined && (
            <IconButton
              label={t("location.refresh")}
              title={t("location.refresh")}
              onClick={onRefreshLocation}
            >
              <RefreshCw size={18} aria-hidden="true" />
            </IconButton>
          )}
        </ButtonGroup>
      )}
    </>
  );
}
