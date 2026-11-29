"use client";

import { motion, type Variants } from "framer-motion";
import type { ReactNode } from "react";

import { LITE_VARIANTS } from "@/components/motion/reveal";
import { useLiteTier, useReducedMotion } from "@/hooks/use-reduced-motion";
import { cn } from "@/lib/utils";

const LITE_ITEM_VARIANTS = LITE_VARIANTS(0.7);

const containerVariants: Variants = {
  hidden: {},
  visible: {
    transition: { staggerChildren: 0.09, delayChildren: 0.05 },
  },
};

const itemVariants: Variants = {
  // Opacity + transform only, so staggered entrances stay on the compositor and
  // never jank on low-end devices. The animated blur was dropped for the same
  // reason as in `Reveal`; the rise, duration and easing are unchanged.
  hidden: { opacity: 0, y: 32 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.7, ease: [0.16, 1, 0.3, 1] },
  },
};

/**
 * Reveals children one after another as the group scrolls into view.
 * Pair with `StaggerItem` for each child.
 */
export function StaggerGroup({
  children,
  className,
  amount = 0.15,
}: {
  children: ReactNode;
  className?: string;
  amount?: number;
}) {
  const shouldReduceMotion = useReducedMotion();

  if (shouldReduceMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      className={cn(className)}
      variants={containerVariants}
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, amount }}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const shouldReduceMotion = useReducedMotion();
  const lite = useLiteTier();

  if (shouldReduceMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      className={cn(className)}
      // The fade alone on the lite tier - see `LITE_VARIANTS`.
      variants={lite ? LITE_ITEM_VARIANTS : itemVariants}
      // Server-rendered hidden; shown by CSS without motion - see globals.css.
      data-reveal
    >
      {children}
    </motion.div>
  );
}
