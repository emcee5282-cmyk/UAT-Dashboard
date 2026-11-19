// Agent Report styles — page-scoped (.ar-page) plus the portaled SHOPS
// pop-up (.ar-portal). Table / strip colors live here, not in the global
// theme tokens (spec §7).
export const AGENT_REPORT_CSS = `
  .ar-page :where(h1, h2, h3, p, span, td, th) { line-height: normal; }
  .ar-page {
    --ink-0: #F7F8FA; --ink-1: #FFFFFF; --ink-2: #F1F2F5; --hair: #DDE0E7;
    font-family: var(--font-manrope), ui-sans-serif, system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .dark .ar-page { --ink-0: #0A0C11; --ink-1: #12151D; --ink-2: #1A1E29; --hair: #262B38; }
  .ar-page .tabular-nums { font-family: var(--font-space-grotesk), ui-monospace, monospace; font-variant-numeric: tabular-nums; }
  main:has(.ar-page) { background: #F7F8FA; }
  .dark main:has(.ar-page) { background: #0A0C11; }

  /* ---- sheet tokens (light) — shared by the page and the
     SHOPS pop-up (.ar-portal, portaled to <body>) ---- */
  .ar-page, .ar-portal {
    --ar-box-bg: #FFFFFF; --ar-box-border: #2B2F3A;
    --ar-text: #1B1E27; --ar-strong: #141726; --ar-odd: #FFFFFF; --ar-even: #E3E8F0; --ar-hover: #D6DFEC;
    --ar-sep: rgba(27,30,39,.16); --ar-leader-border: rgba(27,30,39,.12);
    --ar-dash: #9AA0AB; --ar-drop: rgba(15,40,70,.35); --ar-neg: #B4232F;
    --ar-sec-hi: #3A6EA6; --ar-sec-mid: #265A92; --ar-sec-lo: #17406D; --ar-sec-line: #123459;
    --ar-sec-glow: rgba(255,255,255,.28); --ar-sec-emboss: rgba(0,0,0,.35);
    --ar-day: #F5F8FC; --ar-day-z: #ECF1F8;
    --ar-y-hi: #FFF3CC; --ar-y-lo: #FCE19A; --ar-y-line: #D8B957; --ar-y-ink: #4A3808; --ar-y-val: #FFFFFF;
    --ar-panel: #FFFFFF; --ar-panel-2: #F1F2F5; --ar-line: #E5E7EB; --ar-line-2: #CDD2DF; --ar-muted: #6B7280;
    --ar-bevel-hi: rgba(255,255,255,.95); --ar-bevel-lo: rgba(20,25,50,.10);
    --ar-open: #DCEBFA; --ar-open-line: #A9CBEE; --ar-ob: #FFF6D6;
    --ar-strip: #FFF8E1; --ar-strip-line: #F0DFA6; --ar-strip-ink: #8A6A12;
  }
  .dark .ar-page, .dark .ar-portal {
    --ar-box-bg: #151826; --ar-box-border: #3A4155;
    --ar-text: #E6E9F2; --ar-strong: #F2F4FA; --ar-odd: #171B28; --ar-even: #1F2536; --ar-hover: #263049;
    --ar-sep: rgba(255,255,255,.10); --ar-leader-border: rgba(255,255,255,.10);
    --ar-dash: #6F768F; --ar-drop: rgba(0,0,0,.55); --ar-neg: #FF7A8A;
    --ar-sec-hi: #33618F; --ar-sec-mid: #234E7C; --ar-sec-lo: #163759; --ar-sec-line: #0F2A47;
    --ar-sec-glow: rgba(255,255,255,.18); --ar-sec-emboss: rgba(0,0,0,.5);
    --ar-day: #131725; --ar-day-z: #191E2E;
    --ar-y-hi: #4A3D17; --ar-y-lo: #3B300F; --ar-y-line: #6B5A26; --ar-y-ink: #FBE7A8; --ar-y-val: #1B1F2E;
    --ar-panel: #12151D; --ar-panel-2: #1A1E29; --ar-line: #262B38; --ar-line-2: #33394F; --ar-muted: #9198AC;
    --ar-bevel-hi: rgba(255,255,255,.07); --ar-bevel-lo: rgba(0,0,0,.5);
    --ar-open: #1B3352; --ar-open-line: #2C4F7A; --ar-ob: #2E2810;
    --ar-strip: #2A2410; --ar-strip-line: #4A3F1A; --ar-strip-ink: #E2C46A;
  }

  /* ---- main table ---- */
  .ar-scroll {
    position: relative; overflow: auto; container-type: inline-size;
    background: var(--ar-box-bg);
  }
  .ar-table {
    border-collapse: separate; border-spacing: 0; table-layout: fixed; width: 100%;
    font-size: clamp(10px, 0.8cqi, 11.5px); color: var(--ar-text);
  }
  .ar-table th, .ar-table td { white-space: nowrap; overflow: hidden; text-align: right; }
  .ar-table thead th {
    position: sticky; top: 0; z-index: 4; height: 38px; padding: 3px 5px; text-align: center;
    white-space: normal; line-height: 1.25; font-size: 10px; font-weight: 700; letter-spacing: .03em; color: #FFFFFF;
    background: linear-gradient(180deg, #4A8BC8 0%, #2F75B5 45%, #1F5A92 100%);
    border-right: 1px solid rgba(255,255,255,.18); border-bottom: 1px solid #1F5A92;
    box-shadow: inset 0 1px 0 rgba(255,255,255,.3); /* no drop shadow: it smeared rows scrolling underneath */
  }
  .ar-table thead th:last-child { border-right: 0; }
  .ar-table thead th.ar-ld { left: 0; z-index: 6; }
  .ar-table tbody td {
    height: 31px; padding: 0 4px; font-weight: 400; background: var(--ar-odd);
    border-right: 1px dotted var(--ar-sep); transition: background .12s;
  }
  .ar-table tbody td:last-child { border-right: 0; }
  .ar-table td.ar-dash { color: var(--ar-dash); }
  .ar-table td.ar-neg { color: var(--ar-neg); }
  .ar-table td.ar-bal { font-weight: 600; }
  /* SHOP level: today's rate at the left of DP / WD COMM, amount stays right. */
  .ar-table .ar-rc { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
  .ar-table .ar-rt {
    flex-shrink: 0; padding: 0 4px; border-radius: 4px; font-size: 9.5px; font-weight: 600; line-height: 16px;
    color: #3D39B0; background: #EEEDFC;
  }
  .dark .ar-table .ar-rt { color: #B9B6F5; background: #23215A; }
  /* DP / WD / TL COMM: amount, then the effective % on a small muted line. */
  .ar-table .ar-pc { display: flex; flex-direction: column; align-items: flex-end; line-height: 1.1; }
  .ar-table .ar-pct { font-size: 8.5px; font-weight: 500; color: var(--ar-dash); }
  .ar-table tfoot .ar-pct { color: rgba(255,255,255,.75); }
  .ar-table tbody td.ar-ld {
    position: sticky; left: 0; z-index: 1; text-align: left; padding: 0 6px 0 24px; white-space: nowrap;
    font-weight: 700; letter-spacing: .02em; color: var(--ar-strong);
    border-right: 1px solid var(--ar-leader-border); box-shadow: 4px 0 6px -4px rgba(0,0,0,.10);
  }

  /* leader rows */
  .ar-table tr.ar-lr { cursor: pointer; }
  .ar-table tr.ar-lr:hover td { background: var(--ar-hover); }
  .ar-lk {
    all: unset; cursor: pointer; display: inline-block; max-width: 100%; vertical-align: middle;
    text-align: left; overflow: hidden; text-overflow: ellipsis; border-radius: 4px;
  }
  .ar-lk:hover { color: var(--ui-accent); text-decoration: underline; text-underline-offset: 3px; }
  .ar-lk:focus-visible { outline: 2px solid #2F75B5; outline-offset: 2px; }
  .ar-cv {
    all: unset; position: absolute; left: 4px; top: 50%; width: 16px; height: 16px; margin-top: -8px;
    display: grid; place-items: center; border-radius: 4px; color: var(--ar-muted); cursor: pointer;
  }
  .ar-cv svg { width: 12px; height: 12px; stroke: currentColor; fill: none; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; transition: transform .15s; }
  .ar-cv[aria-expanded="true"] svg { transform: rotate(90deg); }
  .ar-cv[aria-expanded="true"] { color: #2F75B5; }
  .ar-cv:focus-visible { outline: 2px solid #2F75B5; outline-offset: 1px; }

  /* open row — light blue, pinned under the header */
  .ar-table tr.ar-lr.ar-open td,
  .ar-table tr.ar-lr.ar-open:hover td {
    position: sticky; top: var(--ar-st, var(--ar-hh, 38px)); z-index: 2;
    background: var(--ar-open); color: var(--ar-strong);
    border-top: 1px solid var(--ar-open-line); border-bottom: 1px solid var(--ar-open-line);
  }
  .ar-table tr.ar-lr.ar-open td.ar-ld { z-index: 3; left: 0; box-shadow: inset 3px 0 0 #2F75B5, 4px 0 6px -4px rgba(0,0,0,.10); }
  .ar-table tr.ar-lr.ar-open td.ar-dash { color: var(--ar-dash); }
  .ar-table tr.ar-lr.ar-open td.ar-neg { color: var(--ar-neg); }
  .ar-table tr.ar-lr.ar-open .ar-cv { color: #2F75B5; }

  /* daily rows */
  .ar-table tr.ar-day td { height: 27px; font-size: clamp(10px, 0.8cqi, 12px); color: var(--ar-text); background: var(--ar-day); }
  .ar-table tr.ar-day:hover td { background: var(--ar-hover); }
  .ar-table tr.ar-day td.ar-ld {
    padding: 0 8px 0 34px; font-weight: 500; letter-spacing: 0; color: var(--ar-muted);
    box-shadow: inset 4px 0 0 #2F75B5, 4px 0 6px -4px rgba(0,0,0,.10);
  }
  .ar-table tr.ar-day td.ar-dash { color: var(--ar-dash); }
  .ar-table tr.ar-day.ar-ob td { font-weight: 700; color: var(--ar-strong); background: var(--ar-ob); }
  .ar-table tr.ar-day.ar-ob td.ar-ld { font-size: 11px; letter-spacing: .04em; font-weight: 700; color: var(--ar-strong); }
  .ar-table tr.ar-day.ar-ob td.ar-dash { font-weight: 400; color: var(--ar-dash); }
  /* Negatives stay red inside an open section too (the daily/OPENING BAL
     row colors above would otherwise win and turn them black). */
  .ar-table tr.ar-day td.ar-neg, .ar-table tr.ar-day.ar-ob td.ar-neg { color: var(--ar-neg); }
  .ar-table tr.ar-empty td {
    height: 44px; padding: 0 8px; text-align: center; white-space: normal; font-size: 12px;
    color: var(--ar-muted); background: var(--ar-box-bg); border-right: 0;
  }
  .ar-table tr.ar-last td { border-bottom: 2px solid var(--ar-sec-lo); }

  /* GRAND TOTAL */
  .ar-table tfoot td {
    position: sticky; bottom: 0; z-index: 3; height: 34px; padding: 0 4px; font-size: clamp(9.5px, 0.73cqi, 10.5px); color: #FFFFFF; font-weight: 700;
    background: linear-gradient(0deg, #4A8BC8 0%, #2F75B5 45%, #1F5A92 100%);
    border-top: 1px solid #1F5A92; border-bottom: 0; border-right: 1px solid rgba(255,255,255,.18);
    box-shadow: none; /* crisp edge — the upward shadow smeared rows scrolling underneath */
  }
  .ar-table tfoot td:last-child { border-right: 0; }
  .ar-table tfoot td.ar-dash { color: rgba(255,255,255,.7); }
  .ar-table tfoot td.ar-neg { color: #FFD3D8; }
  .ar-table tfoot td.ar-ld { left: 0; z-index: 4; text-align: left; padding: 2px 6px 2px 12px; white-space: normal; line-height: 1.2; font-size: 10.5px; letter-spacing: .05em; }

  .ar-portal :where(span, b, li, i) { line-height: normal; }

  /* ---- level tag next to the title (GROUP REPORT / SHOP REPORT) ---- */
  .ar-kind {
    flex: none; margin-left: 10px; padding: 3px 8px; border-radius: 6px; font-size: 10px; font-weight: 800; letter-spacing: .08em;
    color: var(--ui-accent); background: var(--ui-accent-soft); border: 1px solid color-mix(in srgb, var(--ui-accent) 30%, transparent);
  }

  /* ---- path bar: plain text crumbs, no box / icon ---- */
  .ar-pathbar { display: flex; align-items: center; min-width: 0; }
  .ar-pb-addr { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; height: 34px; overflow-x: auto; scrollbar-width: none; }
  .ar-pb-addr::-webkit-scrollbar { display: none; }
  .ar-pb-seg {
    all: unset; display: inline-flex; align-items: center; border-radius: 4px;
    font-size: 12.5px; font-weight: 500; color: var(--ar-muted); cursor: pointer; white-space: nowrap;
  }
  .ar-pb-seg:hover { color: var(--ui-accent); text-decoration: underline; text-underline-offset: 3px; }
  .ar-pb-seg.ar-cur, .ar-pb-seg.ar-cur:hover { color: var(--ar-strong); font-weight: 700; cursor: default; text-decoration: none; }
  .ar-pb-seg:focus-visible { outline: 2px solid var(--ui-accent); outline-offset: 2px; }
  .ar-pb-sep { flex: none; font-size: 13px; color: var(--ar-muted); }

  /* ---- GROUP / SHOP levels ---- */
  .ar-line-tag {
    font-size: 11px; font-weight: 700; padding: 5px 10px; border-radius: 7px;
    color: var(--ui-accent); background: var(--ui-accent-soft); border: 1px solid color-mix(in srgb, var(--ui-accent) 30%, transparent);
  }
  .ar-merge {
    display: inline-flex; align-items: center; gap: 6px; cursor: pointer; user-select: none;
    font-size: 11px; font-weight: 600; color: var(--ar-muted); padding: 5px 10px; border-radius: 7px;
    border: 1px solid var(--ar-line-2); background: var(--ar-panel);
  }
  .ar-merge:hover { color: var(--ar-strong); }
  .ar-merge input { width: 13px; height: 13px; margin: 0; cursor: pointer; accent-color: var(--ui-accent); }
  .ar-merge:has(input:checked) { color: var(--ui-accent); background: var(--ui-accent-soft); border-color: color-mix(in srgb, var(--ui-accent) 30%, transparent); }
  .ar-merge:has(input:focus-visible) { outline: 2px solid var(--ui-accent); outline-offset: 2px; }
  /* SHOP level: plain-text names, 280px first column so long shop codes
     (…-BK / …-NG) are never cut. */
  .ar-nm { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; }
  .ar-table.ar-wide tbody td.ar-ld { font-size: 12px; letter-spacing: 0; }

  .ar-table thead th { text-align: center; }
  .ar-table thead th.ar-ld { text-align: center; padding: 3px 6px; }
  /* divider before the BALANCE group */
  .ar-table th.ar-bs { border-left: 2px solid rgba(255,255,255,.45); }
  .ar-table td.ar-bs { border-left: 2px solid var(--ar-line-2); }
  .ar-table td.ar-bwc { font-weight: 700; }

  /* days with no deposit and no withdrawal */
  .ar-table tr.ar-day.ar-quiet td { color: var(--ar-dash); }
  .ar-table tr.ar-day.ar-quiet td.ar-neg { color: color-mix(in srgb, var(--ar-neg) 60%, transparent); }

  /* SHOP level: two-line shop label, wallet chips */
  .ar-table.ar-wide tr.ar-lr td { height: 40px; }
  .ar-table.ar-wide tr.ar-wl td { height: 36px; }
  .ar-sl { display: flex; flex-direction: column; justify-content: center; min-width: 0; line-height: 1.2; }
  .ar-sl1 { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .ar-code { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-weight: 800; color: var(--ar-strong); }
  .ar-sub { margin-top: 2px; overflow: hidden; text-overflow: ellipsis; font-size: 10px; font-weight: 500; letter-spacing: 0; color: var(--ar-muted); }
  .ar-table tr.ar-wl td.ar-ld { padding-left: 34px; }

  /* ---- info strip (GROUP / SHOP) ---- */
  .ar-strip {
    display: grid; grid-auto-flow: column; grid-auto-columns: minmax(150px, 1fr); overflow-x: auto;
    background: var(--ar-strip); border-bottom: 1px solid var(--ar-strip-line);
  }
  .ar-sc { display: flex; flex-direction: column; gap: 3px; min-width: 0; padding: 9px 18px; border-right: 1px solid var(--ar-strip-line); }
  .ar-sc:last-child { border-right: 0; }
  .ar-sf-l { font-size: 10px; font-weight: 800; letter-spacing: .07em; color: var(--ar-strip-ink); white-space: nowrap; }
  .ar-sf-v { font-size: 13px; font-weight: 700; color: var(--ar-strong); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* ---- toolbar search ---- */
  .ar-search {
    display: inline-flex; align-items: center; gap: 6px; height: 28px; width: 200px; max-width: 100%; padding: 0 10px;
    border: 1px solid var(--ar-line-2); border-radius: 7px; background: var(--ar-panel); color: var(--ar-muted);
  }
  .ar-search input { all: unset; flex: 1; min-width: 0; font-size: 11.5px; color: var(--ar-strong); }
  .ar-search input::placeholder { color: var(--ar-muted); }
  .ar-search:focus-within { border-color: var(--ui-accent); }

  @media (prefers-reduced-motion: reduce) { .ar-cv svg { transition: none !important; } }
`;
