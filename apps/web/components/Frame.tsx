'use client';

import { motion, useReducedMotion } from 'framer-motion';
import type { ReactNode } from 'react';

/** The page layout shared by every screen: the logo, an optional action, and a panel with the screen's title. */
export function Frame({
  title,
  width = 'narrow',
  action,
  children,
}: {
  title: string;
  width?: 'narrow' | 'wide';
  action?: ReactNode;
  children: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between border-b border-line px-5 py-4 sm:px-8">
        <img src="/brand/original-logo.png" alt="ORIGINAL" width={167} height={97} className="h-9 w-auto" />
        {action}
      </header>
      <main className="flex flex-1 justify-center px-4 py-8 sm:py-12">
        <motion.section
          initial={reduceMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
          className={`w-full rounded-2xl border border-line bg-charcoal p-6 shadow-2xl shadow-black/40 sm:p-8 ${
            width === 'wide' ? 'max-w-5xl' : 'max-w-xl'
          }`}
          aria-labelledby="screen-title"
        >
          <h1 id="screen-title" className="mb-6 text-xl font-semibold tracking-tight">
            {title}
          </h1>
          {children}
        </motion.section>
      </main>
    </div>
  );
}
