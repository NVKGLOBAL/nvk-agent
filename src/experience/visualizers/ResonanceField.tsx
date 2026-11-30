/**
 * VENDORED — NVK's own code, preserved as an asset (Unification Directive).
 * Source: NVKGLOBAL/-CODEXA components/ResonanceField.tsx
 * Recovered 2026-11-21 by the unification gap-fill pass; SHA not recorded in the report.
 * Do not simplify away: this file is the original implementation, kept verbatim
 * except for import-path fixes noted inline where the layout changed.
 */
// FIX: Changed React import to namespace import to resolve framer-motion prop type errors.
import * as React from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import type { ResonanceEffect } from './types';

interface ResonanceFieldProps {
  effects: ResonanceEffect[];
}

export const ResonanceField: React.FC<ResonanceFieldProps> = ({ effects }) => {
  // P8 (2026-11-29): reduced motion — effect cards fade in/out (opacity
  // cross-fade) instead of sliding in from the side; layout shifts stop.
  const reducedMotion = useReducedMotion() ?? false;
  return (
    <div className="bg-slate-900/80 backdrop-blur-sm border border-slate-700 rounded-lg p-6">
      <div className="flex justify-between items-center mb-6">
        <div className="text-lg font-semibold text-slate-200 font-['Cinzel']">Active Resonance Effects</div>
        <div className="flex space-x-3">
          <button className="rounded-button bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 text-sm transition-colors whitespace-nowrap flex items-center">
            <i aria-hidden="true" className="ri-filter-3-line mr-1"></i>Filter
          </button>
          <button className="rounded-button bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 text-sm transition-colors whitespace-nowrap flex items-center">
            <i aria-hidden="true" className="ri-refresh-line mr-1"></i>Refresh
          </button>
        </div>
      </div>
      <div className="space-y-4">
        <AnimatePresence>
          {effects.map((effect) => (
            <motion.div
              key={effect.id}
              layout={reducedMotion ? false : true}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 20 }}
              animate={reducedMotion ? { opacity: 1 } : { opacity: 1, x: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 20 }}
              transition={{ duration: reducedMotion ? 0.15 : 0.4, ease: 'easeOut' }}
              className={`bg-slate-800 rounded p-4 border-l-4 ${effect.borderColorClass}`}
            >
              <div className="flex justify-between">
                <div className={`${effect.textColorClass} text-sm uppercase tracking-wider font-['Cinzel']`}>{effect.source}</div>
                <div className="text-slate-400 text-sm">{effect.time}</div>
              </div>
              <div className="text-slate-200 mt-1 font-['Cormorant']">{effect.text}</div>
              <div className="flex justify-between items-center mt-3">
                <div className="text-xs text-slate-400">Intensity: <span className={`${effect.valueColorClass} tabular-nums`}>{effect.intensity.toFixed(2)}</span></div>
                <div className="text-xs text-slate-400">Duration: <span className={`${effect.valueColorClass} tabular-nums`}>{effect.duration}</span></div>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
};