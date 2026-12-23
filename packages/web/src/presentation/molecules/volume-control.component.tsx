import { Volume1, Volume2, VolumeX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { AlertSound } from "../../application/alert-sound.port";
import { IconButton } from "../atoms/icon-button.component";
import { VolumeSlider } from "../atoms/volume-slider.component";
import { useAlertVolume } from "../hooks/use-alert-volume.hook";
import styles from "./volume-control.module.scss";

interface VolumeControlProps {
  readonly sound: AlertSound;
  readonly on: boolean;
  readonly onChange: (on: boolean) => void;
  /** The browser plays nothing yet: a click unlocks the sound, heard at once, and must not mute it. */
  readonly locked: boolean;
}

/** The alert sounds in the header: a button that mutes them, and their volume below it. */
export function VolumeControl({ sound, on, onChange, locked }: VolumeControlProps) {
  const { t } = useTranslation();
  const volume = useAlertVolume(sound);
  // Moved to the left end but not let go yet.
  const [atZero, setAtZero] = useState(false);
  const shown = on && !atZero ? volume : 0;
  const Icon = locked || shown === 0 ? VolumeX : shown < 50 ? Volume1 : Volume2;
  const label = t(locked ? "alert.soundOff" : on ? "alert.mute" : "alert.unmute");

  return (
    <div className={styles.control}>
      <IconButton
        tone={locked ? "warning" : "normal"}
        label={label}
        title={label}
        onClick={() => {
          if (locked) {
            sound.tryOut();
            return;
          }
          onChange(!on);
          if (!on) sound.tryOut();
        }}
      >
        <Icon size={20} aria-hidden="true" />
      </IconButton>
      <div className={styles.below}>
        <div className={styles.panel}>
          <VolumeSlider
            label={t("alert.volume")}
            min={0}
            value={shown}
            onChange={(value) => {
              setAtZero(value === 0);
              if (value === 0) return;
              sound.setVolume(value);
              if (!on) onChange(true);
            }}
            onChosen={(value) => {
              setAtZero(false);
              if (value === 0) onChange(false);
              else sound.tryOut();
            }}
          />
        </div>
      </div>
    </div>
  );
}
