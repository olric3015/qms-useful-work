import { useEffect, useRef, useState } from "preact/hooks";
import { improvementPercent, type BlockInfo, type Words } from "../../../shared/block-qubo.ts";
import { decodeClaim } from "../../../shared/leaderboard.ts";
import { BitGrid, differences } from "../components/BitGrid.tsx";
import { Address, BlockLink, Fact, Notice, Progress, Tx, TxButton } from "../components/ui.tsx";
import { BlockWorker, blockInfo, checkedFor, claims, claimsError, refreshClaims, saveChecked } from "../lib/blocks.ts";
import { ADDRESS, bestKnownAbi } from "../lib/chain.ts";
import { errorText } from "../lib/errors.ts";
import { count, minus, percent } from "../lib/format.ts";

interface Loaded { solution: string; published: bigint; minerEnergy: bigint }
interface Result { bits: string; words: Words; energy: bigint; moves: number }
type Start = "best" | "miner" | "random";

export function BlockDetail({ block }: { block: number }) {
  const [info, setInfo] = useState<BlockInfo | null>(null);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [progress, setProgress] = useState<{ value: number; text: string } | null>(null);
  const [seconds, setSeconds] = useState(30);
  const [start, setStart] = useState<Start>("best");
  const [result, setResult] = useState<Result | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const worker = useRef<BlockWorker | null>(null);

  const loadInfo = () => { setError(""); blockInfo(block).then(setInfo, (e) => setError(errorText(e))); };
  const stop = () => { worker.current?.stop(); worker.current = null; };
  useEffect(() => {
    loadInfo();
    if (!claims.value) void refreshClaims();
    return stop;
  }, []);

  const all = claims.value ?? [];
  const own = all.filter((c) => c.qmsBlock === block);
  const checked = checkedFor(block, all);
  const best = checked?.claim ?? null;

  /** Downloads the matrix once, then checks the miner's energy and all claims with it. */
  const load = async () => {
    if (worker.current) return worker.current;
    const w = worker.current = new BlockWorker();
    w.onDownload = (value) => setProgress({ value, text: value < 1 ? "Downloading the matrix (4.3 MB)…" : "Reading the matrix…" });
    setProgress({ value: 0, text: "Downloading the matrix (4.3 MB)…" });
    const data = await w.load(block);
    if (data.minerEnergy !== data.published) throw new Error("The published miner energy does not match the matrix.");
    setLoaded(data);
    if (own.length) saveChecked(await w.rank(own), own);
    return w;
  };
  const guarded = async (action: () => Promise<void>) => {
    setError("");
    try { await action(); } catch (e) { stop(); setLoaded(null); setError(errorText(e)); } finally { setProgress(null); }
  };
  const verify = () => guarded(async () => { await load(); });
  const solve = () => guarded(async () => {
    setResult(null);
    setSubmitted(false);
    const w = await load();
    // Read again: loading may just have checked a claim that was not known before.
    const known = checkedFor(block, claims.value ?? [])?.claim;
    const from = start === "random" ? undefined : start === "best" && known ? known.bits : info!.solution;
    const text = (gain: number) => (gain > 0 && from ? `Searching. ${percent((gain / Math.abs(Number(info!.objective))) * 100)} below the start so far…` : "Searching…");
    setProgress({ value: 0, text: "Searching…" });
    w.onSearch = (elapsed, gain) => setProgress({ value: elapsed / (seconds * 1000), text: text(gain) });
    setResult(await w.solve(seconds, from, crypto.getRandomValues(new Int32Array(1))[0]));
  });
  const cancel = () => { stop(); setLoaded(null); setProgress(null); };

  const shown = result?.bits ?? best?.bits;
  const target = best && best.claimedEnergy < (info?.objective ?? 0n) ? best.claimedEnergy : info?.objective;
  const improves = !!result && target !== undefined && result.energy < target;

  return (
    <>
      <p class="back"><a href="#/blocks">Best known</a></p>
      <header class="page-head"><div><h1>Block {block}</h1><p>1024 variables. <BlockLink block={block} /></p></div></header>
      {error && <Notice tone="error" retry={info ? undefined : loadInfo}>{error}</Notice>}
      {claimsError.value && <Notice tone="error" retry={refreshClaims}>Submissions could not be loaded. {claimsError.value}</Notice>}
      {!info && !error && <p class="muted">Reading the block…</p>}
      {info && (
        <div class="split">
          <figure>
            <BitGrid bits={shown ?? info.solution} reference={shown && info.solution} label={`Solution for block ${block} as 1024 bits`} />
            <figcaption>
              {!shown ? "The miner's solution, one square per bit."
                : `${result ? "Your" : "The best known"} solution. The ${differences(info.solution, shown)} marked bits differ from the miner's.`}
            </figcaption>
          </figure>
          <div>
            <dl class="facts one">
              <Fact label="Miner energy">
                <span class="mono" id="miner-energy">{minus(String(loaded?.minerEnergy ?? info.objective))}</span>
                <small>{loaded ? <span class="ok">Recomputed from the matrix, matches the published value</span>
                  : <>Published value. <button type="button" class="link" disabled={!!progress} onClick={verify}>Check it in this browser</button></>}</small>
              </Fact>
              <Fact label="Best known energy">
                {best ? <><span class="mono strong">{minus(String(best.claimedEnergy))}</span>
                  <small>{percent(improvementPercent(info.objective, best.claimedEnergy))} lower, by <Address value={best.solver} />. <Tx hash={best.txHash} label="View transaction" /></small></>
                  : own.length && !checked ? <>{own.length} not checked yet <small><button type="button" class="link" disabled={!!progress} onClick={verify}>Check in this browser</button></small></>
                  : <>No valid submission yet</>}
              </Fact>
            </dl>

            <section class="panel">
              <h2>Solve in browser</h2>
              <p class="muted">Tabu search on one CPU thread. It downloads this block's 4.3 MB matrix first.</p>
              <div class="row">
                <label class="field small">Seconds
                  <input type="number" min={1} max={600} value={seconds} disabled={!!progress}
                    onChange={(e) => setSeconds(Math.min(600, Math.max(1, Math.round(Number(e.currentTarget.value)) || 30)))} />
                </label>
                <label class="field">Start from
                  <select value={start} disabled={!!progress} onChange={(e) => setStart(e.currentTarget.value as Start)}>
                    <option value="best">Best known solution</option>
                    <option value="miner">Miner's solution</option>
                    <option value="random">Random bits</option>
                  </select>
                </label>
                {progress ? <button type="button" class="quiet" onClick={cancel}>Cancel</button>
                  : <button type="button" class={improves ? "quiet" : "primary"} onClick={solve}>{result ? "Search again" : "Solve in browser"}</button>}
              </div>
              {progress && <Progress value={progress.value} label={progress.text} />}
              {result && (
                <div class="found" id="result">
                  <p>Found <b class="mono">{minus(String(result.energy))}</b></p>
                  <p>
                    {percent(improvementPercent(info.objective, result.energy))} lower than the miner's energy, after {count(result.moves)} moves.
                    The energy was recomputed exactly from the matrix.
                  </p>
                  {!improves && !submitted && <p>This does not beat the best known energy, so there is nothing to submit. Try more time or another start.</p>}
                </div>
              )}
              {(improves || submitted) && (
                <TxButton label="Submit to BestKnownBoard" disabled={submitted}
                  call={() => ({ address: ADDRESS.bestKnown, abi: bestKnownAbi, functionName: "submit", args: [BigInt(block), result!.words, result!.energy] })}
                  onDone={async (receipt) => {
                    setSubmitted(true);
                    const added = receipt.logs.map((l) => decodeClaim({
                      topics: [...l.topics], data: l.data, block_number: Number(l.blockNumber), index: l.logIndex, transaction_hash: l.transactionHash,
                    })).filter((c) => c !== null);
                    claims.value = [...(claims.value ?? []), ...added];
                    const mine = claims.value.filter((c) => c.qmsBlock === block);
                    if (worker.current) saveChecked(await worker.current.rank(mine), mine);
                  }} />
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}
