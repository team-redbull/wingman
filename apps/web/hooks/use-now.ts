"use client";

import { useEffect, useState } from "react";

/** Now, in ms, moving every `every` ms while the component is shown: for "synced 4 min ago". */
export function useNow(every = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(id);
  }, [every]);
  return now;
}
