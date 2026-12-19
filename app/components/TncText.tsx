'use client';

// Renders Terms & conditions text (format + safety rules: app/lib/tncFormat.ts).
// Used by the agent app (Terms page + Balance gate) AND the admin preview on
// /admin/terms, so what staff preview is exactly what agents see.
// Only <p>, <br>, <strong>, <u> and <mark> are ever produced; every string is a
// React text node (escaped) — no dangerouslySetInnerHTML.
import { Fragment, useMemo } from 'react';
import { parseTnc, type TncInline } from '@/app/lib/tncFormat';

function Inline({ nodes }: { nodes: TncInline[] }) {
  return (
    <>
      {nodes.map((n, i) =>
        n.t === 'text' ? (
          <Fragment key={i}>{n.v}</Fragment>
        ) : n.t === 'br' ? (
          <br key={i} />
        ) : n.t === 'b' ? (
          <strong key={i} className="tnc-b">
            <Inline nodes={n.c} />
          </strong>
        ) : n.t === 'u' ? (
          <u key={i} className="tnc-u">
            <Inline nodes={n.c} />
          </u>
        ) : (
          <mark key={i} className="tnc-mark">
            <Inline nodes={n.c} />
          </mark>
        )
      )}
    </>
  );
}

export default function TncText({ content, className = '' }: { content: string; className?: string }) {
  const doc = useMemo(() => parseTnc(content), [content]);
  return (
    <div className={`tnc-text ${className}`}>
      {doc.map((para, i) => (
        <p key={i}>
          <Inline nodes={para} />
        </p>
      ))}
    </div>
  );
}
