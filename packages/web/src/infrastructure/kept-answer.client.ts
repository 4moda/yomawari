/**
 * Shares one load among its callers and keeps the answer for `keepMs`. A load that throws, or
 * whose answer is not `usable`, is not kept, so the next caller loads again.
 */
export function keepAnswer<T>(
  load: () => Promise<T>,
  keepMs: number,
  usable: (answer: T) => boolean = () => true,
): () => Promise<T> {
  let kept: { readonly answer: Promise<T>; readonly until: number } | undefined;
  return () => {
    if (kept !== undefined && Date.now() < kept.until) return kept.answer;
    const entry = { answer: load(), until: Date.now() + keepMs };
    kept = entry;
    const drop = () => {
      if (kept === entry) kept = undefined;
    };
    entry.answer.then((answer) => {
      if (!usable(answer)) drop();
    }, drop);
    return entry.answer;
  };
}

/** How long to keep a `/data/` file: the same as its Cache-Control. */
export const DATA_FILE_KEEP_MS = 5 * 60_000;
