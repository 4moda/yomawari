import { describe, expect, it, vi } from "vitest";
import { WebAudioAlertSound } from "./web-audio-alert-sound.client";

/** A context that is suspended until resumed, as before the first click; it records the beeps. */
function fakeContext() {
  const beeps: { type: string; hz: number; start: number; stop: number }[] = [];
  const context = {
    state: "suspended",
    currentTime: 1,
    destination: {},
    onstatechange: null as (() => void) | null,
    resume: vi.fn(() => {
      context.state = "running";
      context.onstatechange?.();
      return Promise.resolve();
    }),
    createGain: () => {
      const gain = {
        gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
        connect: () => ({}),
      };
      return gain;
    },
    createOscillator: () => {
      const beep = { type: "", hz: 0, start: 0, stop: 0 };
      beeps.push(beep);
      return {
        set type(type: string) {
          beep.type = type;
        },
        frequency: {
          set value(hz: number) {
            beep.hz = hz;
          },
        },
        connect: (node: { connect: () => unknown }) => node,
        start: (at: number) => {
          beep.start = at;
        },
        stop: (at: number) => {
          beep.stop = at;
        },
      };
    },
  };
  return { context, beeps };
}

describe("WebAudioAlertSound", () => {
  it("plays nothing until a gesture unlocks it, and tells when it is ready", () => {
    const { context, beeps } = fakeContext();
    const create = vi.fn(() => context as unknown as AudioContext);
    const sound = new WebAudioAlertSound(create);
    const changed = vi.fn();
    const stop = sound.subscribe(changed);

    sound.play("near");
    expect(sound.ready()).toBe(false);
    expect(beeps).toHaveLength(0);

    sound.unlock();
    expect(sound.ready()).toBe(true);
    expect(changed).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();

    stop();
    context.onstatechange?.();
    expect(changed).toHaveBeenCalledOnce();
  });

  it("has two falling notes of its own for alerts that stopped", () => {
    const { context, beeps } = fakeContext();
    const sound = new WebAudioAlertSound(() => context as unknown as AudioContext);
    sound.unlock();

    sound.play("stopped");

    expect(beeps.map(({ type, hz }) => `${type} ${String(hz)}`)).toEqual([
      "triangle 440",
      "triangle 294",
    ]);
  });

  it("makes the close alarm longer and sharper than the near one", () => {
    const { context, beeps } = fakeContext();
    const sound = new WebAudioAlertSound(() => context as unknown as AudioContext);
    sound.unlock();

    sound.play("near");
    expect(beeps.map(({ type, hz }) => `${type} ${String(hz)}`)).toEqual(["sine 660", "sine 880"]);
    expect(beeps.every(({ start, stop }) => start >= 1 && stop > start)).toBe(true);

    beeps.length = 0;
    sound.play("close");
    expect(beeps).toHaveLength(4);
    expect(beeps.every(({ type }) => type === "square")).toBe(true);
  });

  it("remembers the volume, plays that loud and tells of the change", async () => {
    const { context } = fakeContext();
    const peaks: number[] = [];
    context.createGain = () => ({
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn((value: number) => {
          if (value > 0) peaks.push(value);
        }),
      },
      connect: () => ({}),
    });
    const sound = new WebAudioAlertSound(() => context as unknown as AudioContext);
    expect(sound.volume()).toBe(50);
    const changed = vi.fn();
    sound.subscribe(changed);
    sound.setVolume(100);
    expect(changed).toHaveBeenCalledOnce();

    sound.tryOut();
    await vi.waitFor(() => {
      expect(peaks).toEqual([0.5, 0.5]);
    });

    expect(new WebAudioAlertSound().volume()).toBe(100);
    localStorage.setItem("yomawari.alert-volume", "loud");
    expect(new WebAudioAlertSound().volume()).toBe(50);
    localStorage.clear();
  });

  it("stays silent in a browser without Web Audio", () => {
    const sound = new WebAudioAlertSound(() => {
      throw new ReferenceError("AudioContext is not defined");
    });
    sound.subscribe(() => undefined);
    sound.unlock();
    sound.play("close");

    expect(sound.ready()).toBe(false);
  });
});
