export interface LogReadRange {
  /** Offset to start reading from (default 0). Units belong to the LogFolder implementation. */
  readonly start?: number;
  /** Maximum bytes to read. The implementation aligns this to whole characters. */
  readonly maxBytes?: number;
  /** When true, read at most `maxBytes` ending at the file's end (but not before `start`). */
  readonly fromEnd?: boolean;
  /**
   * When true, drop text after the last line break so `text` ends on `\n` (or is empty) and
   * `nextOffset` points right after it.
   */
  readonly completeLines?: boolean;
}

export interface LogTextChunk {
  /** Decoded text with byte order marks kept so offsets stay aligned with the source. */
  readonly text: string;
  /** Offset where `text` starts in the file. */
  readonly startOffset: number;
  /** Offset right after `text` (never inside a character). */
  readonly nextOffset: number;
  /** True when the read started after the requested `start` (e.g. `fromEnd` skipped ahead). */
  readonly skippedStart: boolean;
}

/** A single readable snapshot of a log file. Byte slicing and decoding stay in infrastructure. */
export interface LogFile {
  /** Total size of this snapshot in the same units as `LogReadRange` / `LogTextChunk` offsets. */
  readonly size: number;
  /** True when the snapshot ends with an incomplete character (e.g. a lone UTF-16LE byte). */
  readonly hasPartialChar: boolean;
  /** Decodes a range of this snapshot without loading the whole file. */
  readRange(range?: LogReadRange): Promise<LogTextChunk>;
}

/** A folder of game logs the user chose, readable but never written. Implemented in infrastructure. */
export interface LogFolder {
  readonly name: string;
  /** Whether it can be read without asking the user. */
  mayRead(): Promise<boolean>;
  /** Asks the user to allow reading; call it from a click. */
  askToRead(): Promise<boolean>;
  /** The names of the files directly in the folder. */
  fileNames(): Promise<readonly string[]>;
  /** Opens a snapshot of the file as it is now. */
  open(fileName: string): Promise<LogFile>;
}

export interface LogFolders {
  /** False in a browser that cannot open folders (only Chrome and Edge can). */
  readonly supported: boolean;
  /** The folder chosen before; null when there is none. */
  remembered(): Promise<LogFolder | null>;
  /** Lets the user choose a folder and remembers it; null when they cancel. Call it from a click. */
  choose(): Promise<LogFolder | null>;
  /** Forgets the remembered folder. */
  forget(): Promise<void>;
}
