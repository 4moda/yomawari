import { useState } from "react";
import styles from "./report-image.module.scss";

interface ReportImageProps {
  /** A picture on CCP's image server; null when there is none. */
  src: string | null;
  /** Whose picture it is: its first letter stands in for a missing one. */
  label: string;
  /** What a screen reader says; empty when the name is written beside the picture. */
  alt: string;
  /** What the pointer shows on it. */
  title?: string;
  /** In the rows of a list. */
  small?: boolean;
}

/** A small square picture with a fixed size, so that loading it moves nothing. */
export function ReportImage({ src, label, alt, title, small = false }: ReportImageProps) {
  // The address that failed, so that another picture in the same place is tried again.
  const [failed, setFailed] = useState<string | null>(null);

  const size = `${styles.image ?? ""} ${small ? (styles.small ?? "") : ""}`;
  if (src === null || src === failed) {
    return (
      <span
        className={`${size} ${styles.missing ?? ""}`}
        {...(alt === "" ? { "aria-hidden": true } : { role: "img", "aria-label": alt })}
        title={title}
      >
        {Array.from(label)[0]?.toUpperCase()}
      </span>
    );
  }
  return (
    <img
      className={size}
      // Before src, so that a long list asks only for the pictures in sight.
      loading="lazy"
      src={src}
      alt={alt}
      title={title}
      draggable={false}
      onError={() => {
        setFailed(src);
      }}
    />
  );
}
