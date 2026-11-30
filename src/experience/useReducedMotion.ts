/**
 * NVK Agent — shared prefers-reduced-motion handling (P8, 2026-11-29).
 *
 * One hook + one plain function so every motion site — CSS, GSAP, the
 * three.js loops, framer-motion — reads the same preference. Reduced
 * motion collapses movement to instant state changes and opacity/color
 * cross-fades; it never suppresses a state change itself. A plan node
 * still lights the moment its pipeline event arrives — HOW it appears
 * changes, never WHETHER or WHEN.
 */
import { useEffect, useState } from 'react';

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}
