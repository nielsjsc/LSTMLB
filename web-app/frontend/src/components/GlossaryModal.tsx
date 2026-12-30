import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { METRIC_GLOSSARY } from './InfoTooltip';

export interface GlossaryEntry {
  term: string;
  label: string;
  definition?: string;
}

interface GlossaryModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  entries: GlossaryEntry[];
}

/**
 * Touch-friendly bottom sheet (mobile) / compact modal (desktop) for stat and valuation definitions.
 * Replaces inline `?` icons in table headers so headers stay narrow and mobile taps stay >= 44px.
 */
const GlossaryModal: React.FC<GlossaryModalProps> = ({
  open,
  onClose,
  title = 'Metric Glossary',
  entries,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const resolved = entries
    .map((e) => ({
      label: e.label,
      definition: e.definition || METRIC_GLOSSARY[e.term],
    }))
    .filter((e): e is { label: string; definition: string } => Boolean(e.definition));

  return createPortal(
    <div
      className="fixed inset-0 z-[9990] flex items-end sm:items-center justify-center bg-slate-900/45 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg bg-white rounded-t-lg sm:rounded-sm border border-slate-200 shadow-xl max-h-[78vh] flex flex-col safe-bottom"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200">
          <h3 className="text-[14px] sm:text-xs font-bold uppercase tracking-wider text-slate-900">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close glossary"
            className="min-h-[44px] min-w-[44px] sm:min-h-[28px] sm:min-w-[28px] inline-flex items-center justify-center text-slate-500 hover:text-slate-900 text-lg sm:text-sm font-semibold"
          >
            &times;
          </button>
        </div>

        <dl className="overflow-y-auto px-4 py-3 divide-y divide-slate-100 text-[13px] sm:text-[12px]">
          {resolved.map((item) => (
            <div key={item.label} className="py-2 flex items-baseline gap-3">
              <dt className="w-24 shrink-0 font-mono font-semibold text-navy-700">
                {item.label}
              </dt>
              <dd className="text-slate-700 leading-snug">{item.definition}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>,
    document.body
  );
};

export default GlossaryModal;
