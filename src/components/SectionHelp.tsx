'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** Native disclosure works with keyboard and touch as well as pointer input. */
export function SectionHelp({ label, children }: { label: string; children: ReactNode }) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOnClick = (event: MouseEvent) => {
      const element = disclosure.current;
      // Let the trigger use its native toggle; every other page click closes it.
      if (element?.open && !element.querySelector('summary')?.contains(event.target as Node)) {
        element.open = false;
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && disclosure.current?.open) {
        disclosure.current.open = false;
        disclosure.current.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('click', closeOnClick, true);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('click', closeOnClick, true);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);
  return <details ref={disclosure} className="relative shrink-0">
    <summary aria-label={label} className="list-none cursor-pointer rounded-full bg-gray-200 text-gray-600 w-5 h-5 text-center text-xs font-bold leading-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mongodb-forest">?</summary>
    <div className="absolute top-full left-0 mt-2 w-64 max-w-[calc(100vw-3rem)] p-3 bg-gray-900 text-white text-xs rounded-lg shadow-xl z-20 space-y-2 normal-case font-normal tracking-normal">
      {children}
    </div>
  </details>;
}
