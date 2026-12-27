import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { improvementPercent } from "../../../shared/block-qubo.ts";
import { Address, Notice, Tx } from "../components/ui.tsx";
import { blockInfo, checkBlock, checkedFor, claims, claimsError, recentBlocks, refreshClaims } from "../lib/blocks.ts";
import { errorText } from "../lib/errors.ts";
import { minus, percent } from "../lib/format.ts";

const PAGE = 25;
const PARALLEL = 3; // blocks checked at the same time
const AUTO = 3; // blocks checked without asking; each one is a 4 MB download

const Cell = ({ label, children, num }: { label: string; children: ComponentChildren; num?: boolean }) => (
  <td data-label={label} class={num ? "num" : undefined}>{children}</td>
);

const Head = () => (
  <thead><tr>
    <th>Block</th><th class="num">Miner energy</th><th class="num">Best known energy</th><th class="num">Improvement</th><th>Solver</th><th>Status</th>
  </tr></thead>
);

function useMinerEnergy(block: number, known?: string) {
  const [energy, setEnergy] = useState(known ?? "");
  useEffect(() => { if (!known) blockInfo(block).then((i) => setEnergy(String(i.objective)), (e) => setEnergy(errorText(e))); }, [block, known]);
  return known ?? energy;
}

type Work = Record<number, "queued" | "checking" | string>;

function Row({ block, work, check }: { block: number; work: Work; check: (blocks: number[]) => void }) {
  const all = claims.value ?? [];
  const result = checkedFor(block, all);
  const has = all.some((c) => c.qmsBlock === block);
  const miner = useMinerEnergy(block, result?.minerEnergy);
  const known = /^-?\d+$/.test(miner);
  const best = result?.claim;
  const state = work[block];
  const status = state === "checking" ? "Checking…" : state === "queued" ? "Waiting…"
    : best ? <><span class="tag valid">Valid</span> <Tx hash={best.txHash} label="Transaction" /></>
    : result ? <span class="tag">No valid claim</span>
    : has ? <><button type="button" class="quiet tiny" onClick={() => check([block])}>Check claims</button>{state && <small class="error">{state}</small>}</>
    : <a href={`#/blocks/${block}`}>Solve</a>;
  return (
    <tr data-block={block} data-valid={best ? "" : undefined}>
      <Cell label="Block"><a href={`#/blocks/${block}`}><b>{block}</b></a></Cell>
      <Cell label="Miner energy" num>{known ? <span class="mono">{minus(miner)}</span> : <span class="muted">{miner || "…"}</span>}</Cell>
      <Cell label="Best known energy" num>
        {best ? <span class="mono strong">{minus(String(best.claimedEnergy))}</span> : <span class="muted">{has && !result ? "Not checked" : "Miner's"}</span>}
      </Cell>
      <Cell label="Improvement" num>{best && known ? percent(improvementPercent(BigInt(miner), best.claimedEnergy)) : <span class="muted">None</span>}</Cell>
      <Cell label="Solver">{best ? <Address value={best.solver} /> : <span class="muted">{has ? "Not checked" : "Miner"}</span>}</Cell>
      <Cell label="Status">{status}</Cell>
    </tr>
  );
}

export function Blocks() {
  const [recent, setRecent] = useState<number[] | null>(null);
  const [recentError, setRecentError] = useState("");
  const [shownClaims, setShownClaims] = useState(PAGE);
  const [shownRecent, setShownRecent] = useState(10);
  const [work, setWork] = useState<Work>({});
  const [queue, setQueue] = useState<number[]>([]);
  const active = useRef(new Set<number>());
  const [open, setOpen] = useState("");

  const loadRecent = () => recentBlocks().then((b) => { setRecent(b); setRecentError(""); }, (e) => setRecentError(errorText(e)));
  useEffect(() => { void refreshClaims(); void loadRecent(); }, []);

  const all = claims.value;
  const blocks = [...new Set(all?.map((c) => c.qmsBlock))].sort((a, b) => b - a);
  const visible = blocks.slice(0, shownClaims);

  const check = (list: number[]) => {
    setWork((w) => ({ ...w, ...Object.fromEntries(list.map((b) => [b, "queued"])) }));
    setQueue((q) => [...new Set([...q, ...list])]);
  };
  useEffect(() => {
    if (!claims.value) return;
    for (const block of queue.slice(0, PARALLEL)) {
      if (active.current.has(block)) continue;
      active.current.add(block);
      setWork((w) => ({ ...w, [block]: "checking" }));
      checkBlock(block, claims.value).then(() => "", errorText).then((message) => {
        active.current.delete(block);
        setWork((w) => ({ ...w, [block]: message }));
        setQueue((q) => q.filter((b) => b !== block));
      });
    }
  }, [queue]);
  // New claims that the site's stored results do not cover yet.
  useEffect(() => {
    if (!all || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const fresh = visible.filter((b) => !checkedFor(b, all)).slice(0, AUTO);
    if (fresh.length) check(fresh);
  }, [all]);

  const go = (e: Event) => {
    e.preventDefault();
    if (/^\d+$/.test(open.trim())) location.hash = `#/blocks/${Number(open)}`;
  };
  return (
    <>
      <header class="page-head">
        <div>
          <h1>Best known solutions</h1>
          <p>
            Every QMS block comes with a 1024-variable problem and its miner's solution. Lower energy is better.
            The contract only logs claims, so the energies here are recomputed from each block's matrix.
          </p>
        </div>
        <form class="open-block" onSubmit={go}>
          <label class="field">Open any block
            <span class="input"><input inputMode="numeric" placeholder="223800" value={open} onInput={(e) => setOpen(e.currentTarget.value)} /></span>
          </label>
          <button class="quiet" type="submit">Open</button>
        </form>
      </header>

      <section>
        <div class="section-head">
          <h2>Blocks with submissions</h2>
          {visible.length > 0 && (
            <button type="button" class="quiet" disabled={queue.length > 0} onClick={() => check(visible)}>
              {queue.length ? `Checking, ${queue.length} left` : `Recheck in this browser (${Math.round(visible.length * 4.33)} MB)`}
            </button>
          )}
        </div>
        {visible.length > 0 && (
          <p class="muted">
            A submission is valid if its claimed energy is exactly right. Results are stored with the site and used only
            while a block's submissions are unchanged. You can repeat every check yourself.
          </p>
        )}
        {claimsError.value && <Notice tone="error" retry={refreshClaims}>Submissions could not be loaded. {claimsError.value}</Notice>}
        {!all && !claimsError.value && <p class="muted">Reading submissions from the chain…</p>}
        {all?.length === 0 && <p class="muted">No submissions yet.</p>}
        {visible.length > 0 && <table id="submissions"><Head /><tbody>{visible.map((b) => <Row key={b} block={b} work={work} check={check} />)}</tbody></table>}
        {blocks.length > shownClaims && <button type="button" class="quiet" onClick={() => setShownClaims(shownClaims + PAGE)}>Show more</button>}
      </section>

      <section>
        <h2>Recent blocks</h2>
        {recentError && <Notice tone="error" retry={loadRecent}>Recent blocks could not be loaded. {recentError}</Notice>}
        {!recent && !recentError && <p class="muted">Reading recent blocks…</p>}
        {recent && <table id="recent"><Head /><tbody>{recent.slice(0, shownRecent).map((b) => <Row key={b} block={b} work={work} check={check} />)}</tbody></table>}
        {recent && recent.length > shownRecent && <button type="button" class="quiet" onClick={() => setShownRecent(shownRecent + 10)}>Show more</button>}
      </section>
    </>
  );
}
