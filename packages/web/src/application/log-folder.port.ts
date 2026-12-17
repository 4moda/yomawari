/** A folder of game logs the user chose, readable but never written. Implemented in infrastructure. */
export interface LogFolder {
  readonly name: string;
  /** Whether it can be read without asking the user. */
  mayRead(): Promise<boolean>;
  /** Asks the user to allow reading; call it from a click. */
  askToRead(): Promise<boolean>;
  /** The names of the files directly in the folder. */
  fileNames(): Promise<readonly string[]>;
  /** The file as it is now. */
  read(fileName: string): Promise<Blob>;
}

export interface LogFolders {
  /** False in a browser that cannot open folders (only Chrome and Edge can). */
  readonly supported: boolean;
  /** The folder chosen before; null when there is none. */
  remembered(): Promise<LogFolder | null>;
  /** Lets the user choose a folder and remembers it; null when they cancel. Call it from a click. */
  choose(): Promise<LogFolder | null>;
}
