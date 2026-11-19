// GROUP / SHOP levels' info strip — one flat light-yellow row of fields,
// small uppercase label above each value. No hover lists (removed on
// request).
export type InfoCol = { label: string; value: string; num?: boolean };

export default function InfoStrip({ cols }: { cols: InfoCol[] }) {
  return (
    <div className="ar-strip">
      {cols.map((c) => (
        <div key={c.label} className="ar-sc">
          <span className="ar-sf-l">{c.label}</span>
          <span className={`ar-sf-v ${c.num ? 'tabular-nums' : ''}`}>{c.value}</span>
        </div>
      ))}
    </div>
  );
}
