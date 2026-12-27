import { useMemo, useState } from "preact/hooks";
import { parseEther, parseEventLogs, stringToHex, type Hex } from "viem";
import {
  fitInt32, maxCut, pack, portfolio, randomGraph, randomMarket, randomPoints, rng, tsp, type Point, type Qubo,
} from "../../../scripts/v2/qubo.ts";
import { TourMap } from "../components/TourMap.tsx";
import { Fact, Notice, TxButton } from "../components/ui.tsx";
import { ADDRESS, boardAbi, latestTimestamp } from "../lib/chain.ts";
import { KINDS, addReceipt } from "../lib/jobs.ts";

const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
const SIZES = [
  { label: "Cities", min: 3, max: 13, start: 6 },
  { label: "Vertices", min: 2, max: 172, start: 40 },
  { label: "Assets", min: 2, max: 172, start: 30 },
] as const;

interface Draft { qubo: Qubo; meta: Hex; cities: Point[] | null; text: string }

/** Builds the problem from a seed, so the preview is exactly what gets posted. */
function draft(kind: number, size: number, choose: number, seed: number): Draft {
  const random = rng(seed);
  if (kind === 0) {
    const cities = randomPoints(size, random);
    return { qubo: fitInt32(tsp(cities)), meta: stringToHex(JSON.stringify({ cities })), cities, text: "Find the shortest round trip through all cities." };
  }
  if (kind === 1) {
    const weights = randomGraph(size, 0.3, 10, random);
    return {
      qubo: fitInt32(maxCut(weights)), cities: null, text: "Split the vertices into two groups so that the edges between them weigh as much as possible. Edges are random, 30% dense, with weights from 1 to 10.",
      meta: stringToHex(JSON.stringify({ template: "max-cut", vertices: size, density: 0.3, maxWeight: 10, seed })),
    };
  }
  const { returns, cov } = randomMarket(size, random);
  return {
    qubo: fitInt32(portfolio(returns, cov, choose)), cities: null, text: `Choose ${choose} of ${size} assets with the best balance of return and risk. The market is random.`,
    meta: stringToHex(JSON.stringify({ template: "portfolio", assets: size, choose, seed })),
  };
}

const amount = (text: string): bigint | null => (/^\d+(\.\d{1,18})?$/.test(text.trim()) ? parseEther(text.trim()) : null);
const minutes = (text: string): number | null => (/^\d+$/.test(text.trim()) && +text >= 2 && +text <= 43_200 ? +text : null);

function Field({ label, value, onInput, error, unit }: { label: string; value: string; onInput: (v: string) => void; error?: string | false; unit: string }) {
  return (
    <label class="field">{label}
      <span class="input"><input inputMode="decimal" value={value} aria-invalid={!!error} onInput={(e) => onInput(e.currentTarget.value)} /><i>{unit}</i></span>
      {error && <small class="error">{error}</small>}
    </label>
  );
}

export function PostJob() {
  const [kind, setKind] = useState(0);
  const [size, setSize] = useState<number>(SIZES[0].start);
  const [share, setShare] = useState(8);
  const [seed, setSeed] = useState(newSeed);
  const [reward, setReward] = useState("0.01");
  const [bond, setBond] = useState("0.001");
  const [commit, setCommit] = useState("30");
  const [reveal, setReveal] = useState("30");
  const choose = Math.min(share, size);
  const job = useMemo(() => draft(kind, size, choose, seed), [kind, size, choose, seed]);

  const rewardWei = amount(reward);
  const bondWei = amount(bond);
  const [commitMin, revealMin] = [minutes(commit), minutes(reveal)];
  const valid = !!rewardWei && bondWei !== null && commitMin !== null && revealMin !== null;
  const range = SIZES[kind];
  const pick = (k: number) => { setKind(k); setSize(SIZES[k].start); };

  return (
    <>
      <p class="back"><a href="#/jobs">Job board</a></p>
      <h1>Post a job</h1>
      <div class="split wide-left">
        <form onSubmit={(e) => e.preventDefault()}>
          <fieldset class="segments"><legend>Problem</legend>
            {KINDS.map((name, k) => (
              <label key={name}><input type="radio" name="kind" checked={kind === k} onChange={() => pick(k)} /><span>{name}</span></label>
            ))}
          </fieldset>
          <p class="muted">{job.text}</p>
          <label class="field">{range.label}: {size}
            <input type="range" min={range.min} max={range.max} value={size} onInput={(e) => setSize(Number(e.currentTarget.value))} />
          </label>
          {kind === 2 && (
            <label class="field">Assets to choose: {choose}
              <input type="range" min={1} max={size} value={choose} onInput={(e) => setShare(Number(e.currentTarget.value))} />
            </label>
          )}
          <div class="pair">
            <Field label="Reward" unit="QMS" value={reward} onInput={setReward} error={!rewardWei && "Enter an amount above 0."} />
            <Field label="Bond per solver" unit="QMS" value={bond} onInput={setBond} error={bondWei === null && "Enter an amount, or 0."} />
            <Field label="Commit phase" unit="minutes" value={commit} onInput={setCommit} error={commitMin === null && "Enter 2 to 43,200 minutes."} />
            <Field label="Reveal phase" unit="minutes" value={reveal} onInput={setReveal} error={revealMin === null && "Enter 2 to 43,200 minutes."} />
          </div>
          <Notice>A posted job cannot be changed or cancelled. If nobody reveals, you get the reward back.</Notice>
          <TxButton label={rewardWei ? `Post job with ${reward.trim()} QMS reward` : "Post job"} disabled={!valid}
            call={async () => {
              const commitDeadline = await latestTimestamp() + BigInt(commitMin! * 60);
              return {
                address: ADDRESS.v2, abi: boardAbi, functionName: "postJob", value: rewardWei!,
                args: [pack(job.qubo), job.qubo.n, commitDeadline, commitDeadline + BigInt(revealMin! * 60), bondWei!, kind, job.meta],
              };
            }}
            onDone={(receipt) => {
              addReceipt(receipt);
              const [event] = parseEventLogs({ abi: boardAbi, logs: receipt.logs, eventName: "JobPosted" });
              if (event) location.hash = `#/jobs/${event.args.jobId}`;
            }} />
        </form>
        <aside>
          {job.cities && <TourMap cities={job.cities} tour={null} />}
          <dl class="facts"><Fact label="Variables">{job.qubo.n} of 172</Fact><Fact label="Coefficients">{job.qubo.q.length.toLocaleString("en-US")}</Fact></dl>
          <button type="button" class="quiet" onClick={() => setSeed(newSeed())}>{kind === 0 ? "New random cities" : "New random problem"}</button>
        </aside>
      </div>
    </>
  );
}
