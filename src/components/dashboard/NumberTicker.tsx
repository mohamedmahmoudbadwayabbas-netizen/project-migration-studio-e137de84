import { useEffect, useState } from "react";
import { useReducedMotion, useSpring } from "framer-motion";

export function NumberTicker({
  value,
  suffix = "",
  prefix = "",
  className = "",
}: {
  value: number;
  suffix?: string;
  prefix?: string;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const spring = useSpring(value, { stiffness: 110, damping: 20, mass: 0.8 });
  const [display, setDisplay] = useState(() => Math.round(value));

  useEffect(() => {
    if (reduced) {
      setDisplay(Math.round(value));
      return;
    }
    spring.set(value);
  }, [value, reduced, spring]);

  useEffect(() => {
    if (reduced) return;
    const unsub = spring.on("change", (latest) => {
      setDisplay(Math.round(latest));
    });
    return unsub;
  }, [spring, reduced]);

  return (
    <span className={`font-mono tabular-nums ${className}`}>
      {prefix}
      {display.toLocaleString("en-US")}
      {suffix ? ` ${suffix}` : ""}
    </span>
  );
}
