import type { AlertSound, AlertStrength } from "../application/alert-sound.port";

/** One beep: its pitch in Hz, and when it starts and how long it is, in seconds. */
type Beep = readonly [hz: number, at: number, length: number];

/**
 * `near`: two soft notes going up. `close`: a louder, sharper alarm of four. `stopped`: two low notes
 * going down.
 */
const SOUNDS: Record<
  AlertStrength,
  { wave: OscillatorType; volume: number; beeps: readonly Beep[] }
> = {
  near: {
    wave: "sine",
    volume: 0.25,
    beeps: [
      [660, 0, 0.12],
      [880, 0.15, 0.18],
    ],
  },
  close: {
    wave: "square",
    volume: 0.2,
    beeps: [
      [1175, 0, 0.1],
      [880, 0.13, 0.1],
      [1175, 0.26, 0.1],
      [880, 0.39, 0.2],
    ],
  },
  stopped: {
    wave: "triangle",
    volume: 0.3,
    beeps: [
      [440, 0, 0.25],
      [294, 0.3, 0.4],
    ],
  },
};

const VOLUME_KEY = "yomawari.alert-volume";
/** The volume at which the sounds are as loud as SOUNDS says; 100 is twice that. */
const DEFAULT_VOLUME = 50;

function rememberedVolume(): number {
  try {
    const volume = Number(window.localStorage.getItem(VOLUME_KEY));
    return volume >= 1 && volume <= 100 ? volume : DEFAULT_VOLUME;
  } catch {
    // Browser storage is disabled.
    return DEFAULT_VOLUME;
  }
}

/** The alert sounds, made with Web Audio: nothing is downloaded. */
export class WebAudioAlertSound implements AlertSound {
  private context: AudioContext | null = null;
  private chosenVolume = rememberedVolume();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly create: () => AudioContext = () => new AudioContext()) {}

  ready(): boolean {
    return this.context?.state === "running";
  }

  unlock(): void {
    // Stays suspended without a user's gesture; `ready` then keeps saying so.
    void this.open()
      ?.resume()
      .catch(() => undefined);
  }

  subscribe(changed: () => void): () => void {
    this.listeners.add(changed);
    // Where the browser lets the page play at once, it is ready without a click.
    this.open();
    return () => {
      this.listeners.delete(changed);
    };
  }

  play(strength: AlertStrength): void {
    const context = this.context;
    if (context?.state !== "running") return;
    const { wave, volume, beeps } = SOUNDS[strength];
    const peak = (volume * this.chosenVolume) / DEFAULT_VOLUME;
    for (const [hz, at, length] of beeps) {
      const start = context.currentTime + at;
      const oscillator = context.createOscillator();
      oscillator.type = wave;
      oscillator.frequency.value = hz;
      // Faded in and out, so that it does not click.
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.01);
      gain.gain.linearRampToValueAtTime(0, start + length);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + length);
    }
  }

  volume(): number {
    return this.chosenVolume;
  }

  setVolume(volume: number): void {
    this.chosenVolume = volume;
    try {
      window.localStorage.setItem(VOLUME_KEY, String(volume));
    } catch {
      // Not remembered.
    }
    for (const changed of this.listeners) changed();
  }

  tryOut(): void {
    void this.open()
      ?.resume()
      .then(() => {
        this.play("near");
      })
      .catch(() => undefined);
  }

  /** The one audio context, made when first needed; null in a browser that has none. */
  private open(): AudioContext | null {
    if (this.context === null) {
      try {
        this.context = this.create();
      } catch {
        return null;
      }
      this.context.onstatechange = () => {
        for (const changed of this.listeners) changed();
      };
    }
    return this.context;
  }
}
