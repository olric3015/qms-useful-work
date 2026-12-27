import { useState } from "preact/hooks";
import { percent } from "../lib/format.ts";

export interface GapRow { block: number; improvementPercent: number }

/** One bar per measured block, with the median as a line. */
export function GapChart({ rows, median }: { rows: GapRow[]; median: number }) {
  const [active, setActive] = useState<number | null>(null);
  const top = 16;
  const row = active === null ? null : rows[active];
  return (
    <figure class="gap">
      <div class="gap-plot" onPointerLeave={() => setActive(null)}>
        {[0, 5, 10, 15].map((v) => <span class="grid" key={v} style={{ bottom: `${(v / top) * 100}%` }}><i>{v}%</i></span>)}
        <div class="bars">
          {rows.map((r, i) => (
            <a key={r.block} href={`#/blocks/${r.block}`} class={active === i ? "active" : ""}
              aria-label={`Block ${r.block}: ${percent(r.improvementPercent)} lower`}
              onPointerEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}>
              <span style={{ height: `${(r.improvementPercent / top) * 100}%` }} />
            </a>
          ))}
        </div>
        <span class="median" style={{ bottom: `${(median / top) * 100}%` }} />
      </div>
      <figcaption aria-live="polite">
        {row ? <><b>Block {row.block}</b> {percent(row.improvementPercent)} lower than the miner's energy</>
          : <>Each bar is one block, from {rows[0].block} to {rows[rows.length - 1].block}. The line is the median, {percent(median, 1)}.</>}
      </figcaption>
    </figure>
  );
}
