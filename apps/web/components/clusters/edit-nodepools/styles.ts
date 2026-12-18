/**
 * The Nodepools view's motion: a press scales a control to 0.97 for 120ms
 * (feedback, never on a value change), none with reduced motion; a tooltip
 * fades in 150ms, and one opened right after another opens at once.
 */
export const PRESS =
  "transition-[scale,background-color,color] duration-[120ms] ease-out active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100";

export const TIP = "block text-left leading-relaxed duration-150 data-instant:animate-none motion-reduce:animate-none";
