import { useEffect, useId, useRef, type ReactNode } from "react";
import copy from "../../locales/en/terms.json";
import { useClickBeside } from "../hooks/use-click-beside.hook";
import frame from "../molecules/dialog-frame.module.scss";
import styles from "./terms-dialog.module.scss";
import { TermsSections, TermsVersion } from "./terms-text.component";

interface TermsDialogProps {
  /** Above the terms. */
  readonly intro?: string;
  /**
   * After the dialog closed: its Close button, Esc or a click beside it. Without this the dialog
   * cannot be closed, and shows `actions` in place of the Close button.
   */
  readonly onClose?: () => void;
  readonly actions?: ReactNode;
}

/** The terms of use over the page, open as long as it is mounted. Only the text scrolls. */
export function TermsDialog({ intro, onClose, actions }: TermsDialogProps) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const clickBeside = useClickBeside((element) => {
    if (onClose !== undefined) element.close();
  });

  useEffect(() => {
    // StrictMode runs this twice, and an open dialog cannot be opened again.
    if (dialog.current?.open === false) dialog.current.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      className={frame.dialog}
      aria-labelledby={titleId}
      closedby={onClose === undefined ? "none" : "closerequest"}
      onClose={(event) => {
        if (onClose !== undefined) onClose();
        // A browser that does not know `closedby` closed it on Esc.
        else event.currentTarget.showModal();
      }}
      {...clickBeside}
    >
      <div className={frame.header}>
        <div>
          <h2 id={titleId} className={frame.title}>
            {copy.title}
          </h2>
          <TermsVersion />
        </div>
      </div>
      {/* It takes the focus first, so that the arrow keys scroll it. */}
      <div className={styles.text} role="region" aria-labelledby={titleId} tabIndex={0}>
        {intro !== undefined && <p className={styles.intro}>{intro}</p>}
        <TermsSections />
      </div>
      <div className={styles.actions}>
        {onClose === undefined ? (
          actions
        ) : (
          <button type="button" className={styles.button} onClick={() => dialog.current?.close()}>
            {copy.close}
          </button>
        )}
      </div>
    </dialog>
  );
}
