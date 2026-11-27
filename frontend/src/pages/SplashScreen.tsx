import React, { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { BrandLogo } from '../components/BrandLogo';

export function SplashScreen({
  onComplete,
  durationMs = 1550,
}: {
  onComplete: () => void;
  durationMs?: number;
}) {
  const prefersReducedMotion = useReducedMotion();
  const completedRef = useRef(false);
  const [exiting, setExiting] = React.useState(false);

  useEffect(() => {
    const safeDuration = prefersReducedMotion ? 550 : Math.min(Math.max(durationMs, 1200), 1800);
    const fadeStart = Math.max(250, safeDuration - 280);

    const fadeTimer = window.setTimeout(() => {
      setExiting(true);
    }, fadeStart);

    const completeTimer = window.setTimeout(() => {
      if (!completedRef.current) {
        completedRef.current = true;
        onComplete();
      }
    }, safeDuration);

    // Failsafe guarantee so splash can never hang indefinitely
    const failsafeTimer = window.setTimeout(() => {
      if (!completedRef.current) {
        completedRef.current = true;
        onComplete();
      }
    }, 2200);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(completeTimer);
      window.clearTimeout(failsafeTimer);
    };
  }, [durationMs, onComplete, prefersReducedMotion]);

  return (
    <motion.div
      role="status"
      aria-label="RentMyCampus loading"
      initial={{ opacity: 1 }}
      animate={{ opacity: exiting ? 0 : 1 }}
      transition={{ duration: prefersReducedMotion ? 0.15 : 0.28, ease: 'easeOut' }}
      className="fixed inset-0 z-50 bg-[#F7F5EC] text-[#293129] flex flex-col items-center justify-center px-6 select-none"
    >
      <div className="flex flex-col items-center text-center max-w-xs">
        <motion.div
          initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: prefersReducedMotion ? 0.2 : 0.45, ease: [0.22, 1, 0.36, 1] }}
          className="mb-5"
        >
          <BrandLogo className="w-20 h-20 sm:w-24 sm:h-24" />
        </motion.div>

        <motion.h1
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{
            duration: prefersReducedMotion ? 0.15 : 0.38,
            delay: prefersReducedMotion ? 0.05 : 0.24,
            ease: 'easeOut',
          }}
          className="font-heading text-2xl sm:text-[28px] font-bold tracking-tight text-[#293129]"
        >
          RentMyCampus
        </motion.h1>

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{
            duration: prefersReducedMotion ? 0.15 : 0.38,
            delay: prefersReducedMotion ? 0.1 : 0.44,
            ease: 'easeOut',
          }}
          className="mt-1.5 text-sm font-medium text-[#737B70] tracking-wide"
        >
          Your Campus. One Platform.
        </motion.p>
      </div>
    </motion.div>
  );
}
