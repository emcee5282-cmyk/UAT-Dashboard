'use client';

// Reusable shop picker (design makePicker) — always multi-select.
// Selected shops are chips inside the search bar; the dropdown overlays
// what's below (absolute) and scrolls the field into view; matches any
// part of the ID with prefix matches first, highlighted; Wallet / Line /
// Status filters; Select all / Unselect all on the current results; paste
// a list of IDs; Done. Items are the leader's own shops
// (GET /api/agents/search).
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { AgentShopStatus } from '@/app/lib/agentShopStatus';
import { I, Svg } from './icons';
import { useI18n } from './i18n';

export type PickItem = { id: string; wallets: string[]; line: 'cashout' | 'send'; status: AgentShopStatus };
type Key = 'wallet' | 'line' | 'status';

export default function ShopPicker({
  items,
  picked,
  onChange,
  phKey,
  closerRef,
  onToast,
}: {
  items: PickItem[];
  picked: string[];
  onChange: (ids: string[]) => void;
  phKey: string;
  // lets the form's back handler close an open dropdown first
  closerRef: MutableRefObject<(() => boolean) | null>;
  onToast: (msg: string) => void;
}) {
  const { t, g } = useI18n();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [showAdv, setShowAdv] = useState(false);
  const [F, setF] = useState<Record<Key, Set<string>>>({ wallet: new Set(), line: new Set(), status: new Set() });
  const root = useRef<HTMLDivElement>(null);
  const inp = useRef<HTMLInputElement>(null);

  const WALLETS = useMemo(() => [...new Set(items.flatMap((i) => i.wallets))].sort(), [items]);
  const fcount = F.wallet.size + F.line.size + F.status.size;
  const Q = q.trim().toUpperCase();
  // Status filter: "Disconnected" = not active (disconnected or disabled).
  const results = useMemo(
    () =>
      items
        .filter(
          (i) =>
            (!F.wallet.size || i.wallets.some((w) => F.wallet.has(w))) &&
            (!F.line.size || F.line.has(i.line)) &&
            (!F.status.size || F.status.has(i.status === 'active' ? 'active' : 'disconnected')) &&
            (!Q || i.id.toUpperCase().includes(Q))
        )
        .sort((a, b) => Number(!!Q && !a.id.toUpperCase().startsWith(Q)) - Number(!!Q && !b.id.toUpperCase().startsWith(Q)) || a.id.localeCompare(b.id)),
    [items, F, Q]
  );
  const shown = results.slice(0, 60);
  const allOn = results.length > 0 && results.every((i) => picked.includes(i.id));

  const close = () => {
    setOpen(false);
    setShowAdv(false);
  };
  useEffect(() => {
    closerRef.current = open
      ? () => {
          close();
          setQ('');
          inp.current?.blur();
          return true;
        }
      : null;
  }, [open, closerRef]);

  // outside click closes
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      const el = e.target as Node;
      if (el.isConnected && root.current && !root.current.contains(el)) close();
    };
    document.addEventListener('click', h);
    return () => document.removeEventListener('click', h);
  }, [open]);

  const toggle = (id: string) => onChange(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const toggleF = (k: Key, v: string) =>
    setF((p) => {
      const s = new Set(p[k]);
      if (s.has(v)) s.delete(v);
      else s.add(v);
      return { ...p, [k]: s };
    });

  const hl = (id: string) => {
    if (!Q) return id;
    const k = id.toUpperCase().indexOf(Q);
    if (k < 0) return id;
    return (
      <>
        {id.slice(0, k)}
        <mark>{id.slice(k, k + Q.length)}</mark>
        {id.slice(k + Q.length)}
      </>
    );
  };

  const fc = (k: Key, v: string, label: string, dot?: string) => (
    <button key={v} type="button" className={`fc${F[k].has(v) ? ' on' : ''}`} onClick={() => toggleF(k, v)}>
      {dot && <i className={dot} />}
      {label}
    </button>
  );
  const statusLabel = (s: AgentShopStatus) => (s === 'active' ? t('active') : s === 'disabled' ? g('disabled') : t('disconnected'));
  const x = <Svg inner={I.x} size={12} sw={2.6} />;

  return (
    <div className="picker" ref={root}>
      <div className="pk-in">
        <Svg inner={I.search} size={17} sw={2.2} />
        <div
          className="pk-tags"
          onClick={(e) => {
            if ((e.target as Element).closest('[data-rm]')) return;
            inp.current?.focus();
          }}
        >
          {picked.map((id) => (
            <span key={id} className="sel-chip">
              {id}
              <button
                type="button"
                data-rm
                aria-label={`Remove ${id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(picked.filter((p) => p !== id));
                }}
              >
                {x}
              </button>
            </span>
          ))}
          <input
            ref={inp}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder={picked.length ? '' : t(phKey)}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onFocus={() => {
              setOpen(true);
              // bring the field near the top so the whole dropdown is visible
              const body = root.current?.closest('.nt-body');
              if (body && root.current) {
                const top = root.current.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - 34;
                body.scrollTo({ top, behavior: 'smooth' });
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (results.length === 1) toggle(results[0].id);
              }
              if (e.key === 'Backspace' && !q && picked.length) onChange(picked.slice(0, -1));
            }}
            onPaste={(e) => {
              // paste a list: "AGATA001, AGATA002 IPHONE003" or one per line
              const toks = e.clipboardData.getData('text').toUpperCase().split(/[\s,;]+/).filter(Boolean);
              if (toks.length < 2) return;
              e.preventDefault();
              const byUp = new Map(items.map((i) => [i.id.toUpperCase(), i.id]));
              const ok = toks.filter((k) => byUp.has(k));
              const bad = toks.filter((k) => !byUp.has(k));
              onChange([...new Set([...picked, ...ok.map((k) => byUp.get(k)!)])]);
              setQ('');
              onToast(`${t('added')} ${ok.length}${bad.length ? ` · ${bad.length} ${t('notFound')}: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? '…' : ''}` : ''}`);
            }}
          />
        </div>
        <button
          type="button"
          className="pk-clr"
          aria-label="Clear all"
          hidden={picked.length < 2}
          onClick={(e) => {
            e.stopPropagation();
            onChange([]);
            inp.current?.focus();
          }}
        >
          {x}
        </button>
        <button
          type="button"
          className={`pk-adv-btn${showAdv || fcount > 0 ? ' on' : ''}`}
          aria-label="Filters"
          onClick={(e) => {
            e.stopPropagation();
            setShowAdv((s) => !s);
            setOpen(true);
          }}
        >
          <Svg inner={I.filters} size={16} sw={2.2} />
          <b>{fcount || ''}</b>
        </button>
      </div>

      <div className={`pk-panel${open ? ' open' : ''}`}>
        <div className="pk-adv" hidden={!showAdv}>
          <div className="fg">
            <span>{t('fWallet')}</span>
            <div>{WALLETS.map((w) => fc('wallet', w, w, 'w-' + w.toLowerCase()))}</div>
          </div>
          <div className="fg">
            <span>{t('fLine')}</span>
            <div>
              {fc('line', 'cashout', t('cashout'))}
              {fc('line', 'send', t('sendMoney'))}
            </div>
          </div>
          <div className="fg">
            <span>{t('fStatus')}</span>
            <div>
              {fc('status', 'active', t('active'), 's-on')}
              {fc('status', 'disconnected', t('disconnected'), 's-off')}
            </div>
          </div>
          {fcount > 0 && (
            <button type="button" className="fc-reset" onClick={() => setF({ wallet: new Set(), line: new Set(), status: new Set() })}>
              {t('resetFilters')}
            </button>
          )}
        </div>
        <div className="pk-bar">
          <span>
            {results.length} {t('results')}
            {picked.length > 0 && (
              <>
                {' · '}
                <b>
                  {picked.length} {t('selected')}
                </b>
              </>
            )}
          </span>
          {results.length > 0 && (
            <button
              type="button"
              className="pk-all"
              onClick={() => {
                const ids = results.map((i) => i.id);
                onChange(allOn ? picked.filter((id) => !ids.includes(id)) : [...new Set([...picked, ...ids])]);
              }}
            >
              {allOn ? t('unselectAll') : t('selectAll')}
            </button>
          )}
        </div>
        <div className="sugg" onMouseDown={(e) => e.preventDefault() /* keep keyboard open */}>
          {shown.length ? (
            <>
              {shown.map((i) => (
                <button key={i.id} type="button" className={picked.includes(i.id) ? 'on' : undefined} onClick={() => toggle(i.id)}>
                  <span className="ck box" />
                  <span className="rw">
                    <span className="rid">{hl(i.id)}</span>
                    <span className="rmeta">
                      {i.wallets[0] && <i className={`w-${i.wallets[0].toLowerCase()}`} />}
                      {i.wallets.join(', ') || '—'} · {i.line === 'cashout' ? t('cashout') : t('sendMoney')} ·{' '}
                      <em className={i.status === 'active' ? 's-on' : 's-off'}>{statusLabel(i.status)}</em>
                    </span>
                  </span>
                </button>
              ))}
              {results.length > shown.length && (
                <div className="none">
                  +{results.length - shown.length} {t('more')}
                </div>
              )}
            </>
          ) : (
            <div className="none">{t('noMatch')}</div>
          )}
        </div>
        <div className="pk-foot">
          <span className="pk-tip">{t('pasteTip')}</span>
          <button
            type="button"
            className="pk-done"
            onClick={() => {
              close();
              setQ('');
              inp.current?.blur();
            }}
          >
            {t('done')}
          </button>
        </div>
      </div>
      <div className="hint pk-hint">{t('scopeHint')}</div>
    </div>
  );
}
