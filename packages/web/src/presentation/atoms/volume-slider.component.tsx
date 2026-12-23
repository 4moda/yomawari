import { useEffect, useEffectEvent, useRef } from "react";
import styles from "./volume-slider.module.scss";

interface VolumeSliderProps {
  readonly label: string;
  readonly min: number;
  /** Up to 100. */
  readonly value: number;
  /** On every move. */
  readonly onChange: (value: number) => void;
  /** When let go, or on a key press. */
  readonly onChosen: (value: number) => void;
}

export function VolumeSlider({ label, min, value, onChange, onChosen }: VolumeSliderProps) {
  const input = useRef<HTMLInputElement>(null);
  const chosen = useEffectEvent(() => {
    onChosen(Number(input.current?.value));
  });

  // React's onChange is the browser's `input` event, on every move; only `change` tells the end.
  useEffect(() => {
    const element = input.current;
    const listener = () => {
      chosen();
    };
    element?.addEventListener("change", listener);
    return () => element?.removeEventListener("change", listener);
  }, []);

  return (
    <input
      ref={input}
      type="range"
      className={styles.slider}
      aria-label={label}
      min={min}
      max={100}
      step={5}
      value={value}
      onChange={(event) => {
        onChange(Number(event.target.value));
      }}
    />
  );
}
