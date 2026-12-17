import { useRef } from "react";
import { formatAge } from "../../domain/report.value";
import { useNow } from "../hooks/use-now.hook";

interface AgeProps {
  /** When it happened, in ms on this computer's clock. */
  at: number;
  /** The element: "text" in the map's SVG. */
  as?: "span" | "text";
  /** The words around the age. */
  format?: (age: string) => string;
  className?: string | undefined;
  x?: number;
  dy?: string;
}

/**
 * How long ago `at` was, counting up each second. Only this element is drawn again, not what it
 * is in.
 */
export function Age({ at, as = "span", format = (age) => age, ...attributes }: AgeProps) {
  const element = useRef<HTMLSpanElement & SVGTextElement>(null);
  const now = useNow(element);
  const Element = as as "span";
  return (
    <Element ref={element} {...attributes}>
      {format(formatAge(at, now))}
    </Element>
  );
}
