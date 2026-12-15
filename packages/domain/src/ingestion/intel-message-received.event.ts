/** A new line of an intel channel; Intel reads it. */
export interface IntelMessageReceived {
  readonly channel: string;
  readonly time: Date;
  readonly speaker: string;
  readonly text: string;
}

export function createIntelMessageReceived(line: IntelMessageReceived): IntelMessageReceived {
  const { channel, time, speaker, text } = line;
  return Object.freeze({ channel, time, speaker, text });
}
