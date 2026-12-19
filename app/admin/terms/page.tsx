'use client';

// Staff → Terms & conditions (/admin/terms, tnc.manage; the proxy and
// /api/admin/tnc enforce it, not this page). The terms are written in English
// AND Bangla (tabs); agents see the language of their app. From version 2 on
// a short "What's new" note (EN + BN) is required — agents see it at the top.
// Edit → Save draft (kept, agents don't see it) → Publish (confirm: every
// agent must accept again). Published versions are never edited — each
// publish is a new version. Markup: **bold**, __underline__, ==highlight==
// (app/lib/tncFormat.ts); the preview uses the same renderer as the agent app.
import { useEffect, useRef, useState } from 'react';
import StaffPageShell from '@/app/components/StaffPageShell';
import TncText from '@/app/components/TncText';
import { TNC_MAX_LENGTH, wrapSelection, type TncMarker } from '@/app/lib/tncFormat';
import { EMPTY_TNC_FIELDS, TNC_SUMMARY_MAX, publishError, type TncFields } from '@/app/lib/tnc';

type TextRow = { content: string; contentBn: string | null; summary: string | null; summaryBn: string | null };
type AdminTnc = {
  active: (TextRow & { version: number; publishedAt: string }) | null;
  draft: (TextRow & { savedAt: string }) | null;
  versions: { version: number; publishedAt: string | null; active: boolean }[];
};
type Lang = 'en' | 'bn';

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

// Draft first; else the active text (its old "What's new" is not carried over).
function fieldsFrom(d: AdminTnc): TncFields {
  if (d.draft) return { content: d.draft.content, contentBn: d.draft.contentBn ?? '', summary: d.draft.summary ?? '', summaryBn: d.draft.summaryBn ?? '' };
  if (d.active) return { ...EMPTY_TNC_FIELDS, content: d.active.content, contentBn: d.active.contentBn ?? '' };
  return EMPTY_TNC_FIELDS;
}
const sameFields = (a: TncFields, b: TncFields) => a.content === b.content && a.contentBn === b.contentBn && a.summary === b.summary && a.summaryBn === b.summaryBn;

const BTN =
  'inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--hair)] bg-[var(--ink-1)] px-3 text-xs font-medium text-[var(--text-hi)] hover:border-[var(--ui-accent)] disabled:cursor-not-allowed disabled:opacity-50';
const BTN_PRIMARY =
  'inline-flex h-8 items-center rounded-lg bg-[var(--ui-accent)] px-3 text-xs font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50';
const CARD = 'rounded-xl border border-[var(--hair)] bg-[var(--ink-1)]';
const TA = 'w-full resize-none bg-transparent px-4 py-3 text-sm leading-relaxed text-[var(--text-hi)] outline-none placeholder:text-[var(--text-low)]';
const Req = () => <span className="text-rose-500">*</span>;

export default function AdminTermsPage() {
  const [data, setData] = useState<AdminTnc | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [fields, setFields] = useState<TncFields>(EMPTY_TNC_FIELDS);
  const [saved, setSaved] = useState<TncFields>(EMPTY_TNC_FIELDS); // what the server has
  const [lang, setLang] = useState<Lang>('en');
  const [busy, setBusy] = useState<'save' | 'publish' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);

  // Fetched on open and on Refresh / after Publish (bump reloadKey). Reloading
  // replaces the editor text with the server's draft (else the active text).
  const [reloadKey, setReloadKey] = useState(0);
  const load = () => setReloadKey((k) => k + 1);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/admin/tnc', { cache: 'no-store', signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<AdminTnc>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => {
        const f = fieldsFrom(d);
        setLoadError(false);
        setData(d);
        setFields(f);
        setSaved(f);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setLoadError(true);
      });
    return () => ctrl.abort();
  }, [reloadKey]);

  const textKey = lang === 'en' ? 'content' : 'contentBn';
  const summaryKey = lang === 'en' ? 'summary' : 'summaryBn';
  const text = fields[textKey];
  const set = (k: keyof TncFields, v: string) => setFields((f) => ({ ...f, [k]: v }));

  const hasActive = data?.active != null;
  const dirty = !sameFields(fields, saved);
  const sameAsActive = !!data?.active && fields.content === data.active.content && fields.contentBn === (data.active.contentBn ?? '');
  const tooLong =
    fields.content.length > TNC_MAX_LENGTH || fields.contentBn.length > TNC_MAX_LENGTH || fields.summary.length > TNC_SUMMARY_MAX || fields.summaryBn.length > TNC_SUMMARY_MAX;

  function applyMarker(marker: TncMarker) {
    const ta = taRef.current;
    if (!ta) return;
    const next = wrapSelection(text, ta.selectionStart, ta.selectionEnd, marker);
    set(textKey, next.value);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(next.start, next.end);
    });
  }

  async function saveDraft() {
    setBusy('save');
    setMsg(null);
    try {
      const res = await fetch('/api/admin/tnc', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields) });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Could not save the draft.');
      setSaved(fields);
      setData((d) => d && { ...d, draft: { ...fields, savedAt: new Date().toISOString() } });
      setMsg({ ok: true, text: 'Draft saved. Agents don’t see it until you publish.' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not save the draft.' });
    } finally {
      setBusy(null);
    }
  }

  // Publish: check first (same rule as the server), jump to the missing tab.
  function askPublish() {
    const err = publishError(fields, hasActive);
    if (err) {
      setMsg({ ok: false, text: err });
      // Missing terms text → show that language's tab (What's new fields are always visible).
      if (/^Bangla terms/.test(err)) setLang('bn');
      else if (/^English terms/.test(err)) setLang('en');
      return;
    }
    setMsg(null);
    setConfirmOpen(true);
  }

  async function publish() {
    setBusy('publish');
    setMsg(null);
    try {
      const res = await fetch('/api/admin/tnc/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields) });
      const body = (await res.json().catch(() => null)) as { version?: number; error?: string } | null;
      if (!res.ok || body?.version == null) throw new Error(body?.error ?? 'Could not publish.');
      setConfirmOpen(false);
      load();
      setMsg({ ok: true, text: `Version ${body.version} published. Every agent must accept it again.` });
    } catch (e) {
      setConfirmOpen(false);
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not publish.' });
    } finally {
      setBusy(null);
    }
  }

  // Esc closes the confirm (not while publishing).
  useEffect(() => {
    if (!confirmOpen) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && busy !== 'publish') setConfirmOpen(false);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [confirmOpen, busy]);

  const nextVersion = (data?.versions[0]?.version ?? 0) + 1;
  const previewSummary = fields[summaryKey].trim();

  const tab = (l: Lang, label: string) => (
    <button
      type="button"
      onClick={() => setLang(l)}
      aria-pressed={lang === l}
      className={`h-7 rounded-md px-2.5 text-xs font-medium ${lang === l ? 'bg-[var(--ui-accent)] text-white' : 'text-[var(--text-mid)] hover:text-[var(--text-hi)]'}`}
    >
      {label} <span className={lang === l ? 'text-white' : 'text-rose-500'}>*</span>
    </button>
  );

  return (
    <StaffPageShell title="Terms & conditions" onRefresh={load}>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-2">
        {/* Status line + Save draft / Publish (right) */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-mid)]">
          {data == null ? (
            loadError ? (
              <span className="text-rose-600 dark:text-rose-400">Could not load. Try Refresh.</span>
            ) : (
              <span className="kpi-skeleton-bar inline-block h-3 w-64 rounded" />
            )
          ) : (
            <>
              <span>
                {data.active ? (
                  <>
                    Active: <span className="font-medium text-[var(--text-hi)]">version {data.active.version}</span>, published {fmtWhen(data.active.publishedAt)}
                  </>
                ) : (
                  'Nothing published yet — agents see no terms and are not asked to accept.'
                )}
              </span>
              {data.draft && <span>Draft saved {fmtWhen(data.draft.savedAt)}</span>}
              {dirty && <span className="font-medium text-amber-600 dark:text-amber-400">Unsaved changes</span>}
            </>
          )}
          {msg && <span className={msg.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>{msg.text}</span>}
          <div className="ml-auto flex items-center gap-2">
            <button className={BTN} disabled={!data || busy != null || !dirty || tooLong} onClick={() => void saveDraft()}>
              {busy === 'save' ? 'Saving…' : 'Save draft'}
            </button>
            <button className={BTN_PRIMARY} disabled={!data || busy != null || tooLong || sameAsActive} onClick={askPublish}>
              Publish
            </button>
          </div>
        </div>

        <div className="grid min-h-[420px] flex-1 grid-cols-1 gap-3 lg:grid-cols-2">
          {/* Editor */}
          <section className={`${CARD} flex min-h-0 flex-col`}>
            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--hair)] px-3 py-2">
              <div className="mr-auto flex items-center gap-1 rounded-lg border border-[var(--hair)] p-0.5">
                {tab('en', 'English')}
                {tab('bn', 'বাংলা')}
              </div>
              <button type="button" className={BTN} onClick={() => applyMarker('**')} title="Bold: wraps the selection in **…**" disabled={!data}>
                <span className="font-medium">B</span> Bold
              </button>
              <button type="button" className={BTN} onClick={() => applyMarker('__')} title="Underline: wraps the selection in __…__" disabled={!data}>
                <span className="font-medium underline underline-offset-2">U</span> Underline
              </button>
              <button type="button" className={BTN} onClick={() => applyMarker('==')} title="Highlight: wraps the selection in ==…==" disabled={!data}>
                <mark className="tnc-mark rounded px-1 text-[var(--text-hi)]">A</mark> Highlight
              </button>
            </div>
            <textarea
              key={lang}
              ref={taRef}
              value={text}
              lang={lang}
              onChange={(e) => set(textKey, e.target.value)}
              disabled={!data}
              spellCheck
              placeholder={lang === 'en' ? 'Write the terms in English. A blank line starts a new paragraph.' : 'Write the terms in Bangla (বাংলা). A blank line starts a new paragraph.'}
              className={`${TA} min-h-[360px] flex-1`}
            />
            <div className="flex items-center justify-between border-t border-[var(--hair)] px-3 py-2 text-[11px] text-[var(--text-low)]">
              <span>
                Select text, then Bold, Underline or Highlight. <span className="text-[var(--text-mid)]">**bold**</span> · <span className="text-[var(--text-mid)]">__underline__</span> ·{' '}
                <span className="text-[var(--text-mid)]">==highlight==</span>
              </span>
              <span className={text.length > TNC_MAX_LENGTH ? 'text-rose-600 dark:text-rose-400' : ''}>
                {text.length.toLocaleString()} / {TNC_MAX_LENGTH.toLocaleString()}
              </span>
            </div>
          </section>

          {/* Live preview — same renderer as the agent app, in the selected language */}
          <section className={`${CARD} flex min-h-0 flex-col`}>
            <div className="border-b border-[var(--hair)] px-3 py-2.5 text-xs font-medium text-[var(--text-hi)]">
              Preview (as agents see it) · {lang === 'en' ? 'English' : 'বাংলা'}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-sm text-[var(--text-hi)]" lang={lang}>
              {previewSummary && (
                <div className="mb-3 rounded-lg border-l-[3px] border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-3 py-2.5">
                  <p className="mb-1 text-xs font-medium text-[var(--ui-accent)]">
                    {lang === 'en' ? `What's new in version ${nextVersion}` : `সংস্করণ ${nextVersion}-এ নতুন যা আছে`}
                  </p>
                  <TncText content={previewSummary} />
                </div>
              )}
              {text.trim() ? <TncText content={text} /> : <p className="text-[var(--text-low)]">Nothing to preview yet.</p>}
            </div>
          </section>
        </div>

        {/* What's new — required from version 2 on */}
        <section className={CARD}>
          <div className="border-b border-[var(--hair)] px-3 py-2.5 text-xs text-[var(--text-mid)]">
            <span className="font-medium text-[var(--text-hi)]">What’s new in version {nextVersion}</span> {hasActive && <Req />}
            <span className="ml-2">Shown to agents in a box at the top of the terms, so they know what changed.</span>
          </div>
          <div className="grid grid-cols-1 divide-y divide-[var(--hair)] md:grid-cols-2 md:divide-x md:divide-y-0">
            {(['summary', 'summaryBn'] as const).map((k) => (
              <label key={k} className="flex flex-col">
                <span className="px-4 pt-2.5 text-[11px] font-medium text-[var(--text-mid)]">
                  {k === 'summary' ? 'English' : 'বাংলা'} {hasActive && <Req />}
                </span>
                <textarea
                  value={fields[k]}
                  lang={k === 'summary' ? 'en' : 'bn'}
                  onChange={(e) => set(k, e.target.value)}
                  disabled={!data}
                  rows={3}
                  placeholder={k === 'summary' ? 'e.g. Settlement must now be done within 12 hours.' : 'যেমন: এখন থেকে ১২ ঘণ্টার মধ্যে সেটেলমেন্ট করতে হবে।'}
                  className={`${TA} pt-1.5`}
                />
              </label>
            ))}
          </div>
        </section>

        {/* Published versions */}
        {data && data.versions.length > 0 && (
          <section className={CARD}>
            <div className="border-b border-[var(--hair)] px-3 py-2.5 text-xs font-medium text-[var(--text-hi)]">Published versions</div>
            <ul className="divide-y divide-[var(--hair)]">
              {data.versions.map((v) => (
                <li key={v.version} className="flex items-center gap-3 px-3 py-2 text-xs text-[var(--text-mid)]">
                  <span className="w-20 font-medium text-[var(--text-hi)]">Version {v.version}</span>
                  <span>{v.publishedAt ? fmtWhen(v.publishedAt) : '−'}</span>
                  {v.active && (
                    <span className="ml-auto inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-400">
                      Active
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {confirmOpen && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/40 p-4" onClick={() => busy !== 'publish' && setConfirmOpen(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="tnc-pub-title" className={`${CARD} w-full max-w-[420px] p-5 shadow-xl`} onClick={(e) => e.stopPropagation()}>
            <h2 id="tnc-pub-title" className="text-sm font-medium text-[var(--text-hi)]">
              Publish version {nextVersion}?
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-mid)]">
              Every agent-app account will have to read and accept the new terms again before they can open Balance.
              {data?.active ? ` Version ${data.active.version} stops being active.` : ''} A published version can’t be edited — changes later need a new version.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button className={BTN} onClick={() => setConfirmOpen(false)} disabled={busy === 'publish'} autoFocus>
                Cancel
              </button>
              <button className={BTN_PRIMARY} onClick={() => void publish()} disabled={busy === 'publish'}>
                {busy === 'publish' ? 'Publishing…' : 'Publish'}
              </button>
            </div>
          </div>
        </div>
      )}
    </StaffPageShell>
  );
}
