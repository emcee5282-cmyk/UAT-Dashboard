'use client';

// Agent app filter dropdown (Balance + Missing): the Method button beside the
// search bar, and the "Provider" row's Wallet / Status pills under it. One
// open at a time per button; closes on an outside tap, on a pick, and on
// Android back (backStack layer).
import { useCallback, useEffect, useState } from 'react';
import { I, Svg } from './icons';
import { popLayer, pushLayer } from './backStack';

export type DdOption = readonly [value: string, label: string];

export default function FilterDropdown({
  id,
  value,
  options,
  placeholder,
  onChange,
  className = '',
}: {
  id: string; // backStack layer name — unique per dropdown
  value: string;
  options: readonly DdOption[];
  placeholder: string; // shown while the value is 'all'
  onChange: (v: string) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => {
    setOpen(false);
    popLayer(id);
  }, [id]);
  useEffect(() => {
    if (!open) return;
    const h = () => close();
    document.addEventListener('click', h);
    return () => document.removeEventListener('click', h);
  }, [open, close]);

  const sel = options.find((o) => o[0] === value);
  return (
    <div className={`dd ${className}${open ? ' open' : ''}`}>
      <button
        type="button"
        className={`dd-btn${value !== 'all' ? ' on' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          if (open) return close();
          // another dropdown's outside-tap handler closes it (this click reaches document only for others)
          document.dispatchEvent(new MouseEvent('click'));
          setOpen(true);
          pushLayer(id, () => {
            setOpen(false);
            return true;
          });
        }}
      >
        <span>{value === 'all' || !sel ? placeholder : sel[1]}</span>
        <Svg inner={I.chevDown} size={12} sw={2.4} />
      </button>
      <div className="dd-menu" role="listbox">
        {options.map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="option"
            aria-selected={value === k}
            className={`dd-opt${value === k ? ' active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onChange(k);
              close();
            }}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}
