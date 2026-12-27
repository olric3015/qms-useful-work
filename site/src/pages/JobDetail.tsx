import { useEffect, useRef, useState } from "preact/hooks";
import { tourLength, tsp, unpack, decodeTour, chosen } from "../../../scripts/v2/qubo.ts";
import { TourMap } from "../components/TourMap.tsx";
import { Address, ConnectButton, Fact, Notice, Progress, Tx, TxButton } from "../components/ui.tsx";
import { ADDRESS, boardAbi, chainNow, client } from "../lib/chain.ts";
import { errorText } from "../lib/errors.ts";
import { dateTime, minus, plural, qmsAmount } from "../lib/format.ts";
import { KINDS, addReceipt, jobs, jobsError, phaseOf, refreshJobs, type Commit, type Job } from "../lib/jobs.ts";
import { createSecret, downloadSecret, parseSecret, storeSecret, storedSecrets, type Secret } from "../lib/secrets.ts";
import { account } from "../lib/wallet.ts";
import type { JobReply, JobRequest } from "../workers/job.worker.ts";
import { Credit, PhaseTag, timeLeft } from "./Jobs.tsx";

interface Found { bits: bigint; energy: bigint }

/** What a solution means in the terms of the original problem. */
function Meaning({ job, bits, energy }: { job: Job } & Found) {
  if (job.kind === 1) return <>Cut weight {String(-energy)}</>;
  if (job.kind === 2) return <>{plural(chosen(bits, job.n).length, "asset")} chosen</>;
  const tour = job.cities && decodeTour(bits, job.cities.length);
  if (!job.cities) return <>No city coordinates were published</>;
  return tour ? <>Tour length {(tourLength(tour, tsp(job.cities).dist) / 100).toFixed(2)}</> : <>Not a valid tour</>;
}

function Solve({ job, found, onFound }: { job: Job; found: Found | null; onFound: (f: Found) => void }) {
  const [seconds, setSeconds] = useState(10);
  const [running, setRunning] = useState<{ done: number; energy: string | null } | null>(null);
  const [error, setError] = useState("");
  const worker = useRef<Worker | null>(null);
  const stop = () => { worker.current?.terminate(); worker.current = null; };
  useEffect(() => stop, []);

  const solve = async () => {
    setError("");
    setRunning({ done: 0, energy: null });
    try {
      const { packedQ, n } = await client.readContract({ address: ADDRESS.v2, abi: boardAbi, functionName: "getJob", args: [job.id] });
      const { q } = unpack(packedQ, n);
      const result = await new Promise<Found>((resolve, reject) => {
        const w = worker.current = new Worker(new URL("../workers/job.worker.ts", import.meta.url), { type: "module" });
        w.onerror = (e) => reject(new Error(e.message || "The solver stopped unexpectedly."));
        w.onmessage = ({ data }: MessageEvent<JobReply>) => {
          if (data.type === "progress") setRunning({ done: data.elapsedMs / (seconds * 1000), energy: data.energy });
          else if (data.type === "error") reject(new Error(data.message));
          else resolve({ bits: BigInt(data.bits), energy: BigInt(data.energy) });
        };
        w.postMessage({ n, q, cities: job.cities, seconds } satisfies JobRequest);
      });
      // The contract itself scores the solution, in a free read-only call.
      const onChain = await client.readContract({ address: ADDRESS.v2, abi: boardAbi, functionName: "energyOf", args: [job.id, result.bits] });
      if (onChain !== result.energy) throw new Error("The contract computes a different energy for this solution.");
      onFound(result);
    } catch (e) {
      setError(errorText(e));
    } finally {
      stop();
      setRunning(null);
    }
  };
  return (
    <>
      <div class="row">
        <label class="field small">Seconds
          <input type="number" min={1} max={120} value={seconds} disabled={!!running}
            onChange={(e) => setSeconds(Math.min(120, Math.max(1, Math.round(Number(e.currentTarget.value)) || 10)))} />
        </label>
        <button type="button" class={found ? "quiet" : "primary"} disabled={!!running} onClick={solve}>{found ? "Search again" : "Solve in browser"}</button>
      </div>
      {running && <Progress value={running.done} label={running.energy ? <>Best so far <span class="mono">{minus(running.energy)}</span></> : "Loading the matrix…"} />}
      {error && <Notice tone="error">{error}</Notice>}
      {found && (
        <p class="found">
          Found energy <b class="mono">{minus(String(found.energy))}</b>, confirmed by the contract. <Meaning job={job} {...found} />.
          {job.best && ` The best revealed energy is ${minus(String(job.best.energy))}.`}
        </p>
      )}
    </>
  );
}

function CommitSteps({ job, found }: { job: Job; found: Found }) {
  const [secret, setSecret] = useState<Secret | null>(null);
  const [kept, setKept] = useState(false);
  const [error, setError] = useState("");
  const who = account.value;
  // A new solution or account needs a new salt and a new backup.
  useEffect(() => { setSecret(null); setKept(false); setError(""); }, [who, found]);

  const backup = () => {
    try {
      const s = secret ?? createSecret(job.id, found.bits, who!);
      storeSecret(s);
      downloadSecret(s);
      setSecret(s);
      setError("");
    } catch (e) { setError(errorText(e)); }
  };
  if (!who) return <ConnectButton />;
  return (
    <>
      <Notice>
        <b>Keep the backup file.</b> You need its salt to reveal. If you lose it, or do not reveal
        before {dateTime(job.revealDeadline)}, you lose the {qmsAmount(job.bond)} bond.
      </Notice>
      <button type="button" class={secret ? "quiet" : "primary"} onClick={backup}>{secret ? "Download again" : "Download backup file"}</button>
      {error && <Notice tone="error">{error}</Notice>}
      {secret && (
        <>
          <label class="check">
            <input type="checkbox" checked={kept} onChange={(e) => setKept(e.currentTarget.checked)} />
            I have the file, and I will come back to reveal.
          </label>
          <TxButton label={`Commit with ${qmsAmount(job.bond)} bond`} disabled={!kept} onDone={addReceipt}
            call={() => ({ address: ADDRESS.v2, abi: boardAbi, functionName: "commit", args: [job.id, secret.hash], value: job.bond })} />
        </>
      )}
    </>
  );
}

function RevealSteps({ job, mine }: { job: Job; mine: Commit }) {
  const [loaded, setLoaded] = useState<Secret | null>(null);
  const [error, setError] = useState("");
  const secret = loaded ?? storedSecrets(job.id, mine.solver).find((s) => s.hash === mine.hash) ?? null;
  const read = async (file: File | undefined) => {
    if (!file) return;
    try {
      const s = parseSecret(await file.text(), job.id, mine.solver, mine.hash);
      setLoaded(s);
      setError("");
      storeSecret(s);
    } catch (e) { setError(errorText(e)); }
  };
  return (
    <>
      <p>{secret ? "The salt for your commitment is ready." : "This browser does not have the salt for your commitment. Load your backup file."}</p>
      <label class="file">{secret ? "Use a backup file instead" : "Load backup file"}
        <input type="file" accept="application/json,.json" onChange={(e) => read(e.currentTarget.files?.[0])} />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      <TxButton label="Reveal" disabled={!secret || phaseOf(job, chainNow.value) !== "reveal"} onDone={addReceipt}
        call={() => ({ address: ADDRESS.v2, abi: boardAbi, functionName: "reveal", args: [job.id, BigInt(secret!.bits), secret!.salt] })} />
    </>
  );
}

function Actions({ job }: { job: Job }) {
  const [found, setFound] = useState<Found | null>(null);
  const phase = phaseOf(job, chainNow.value);
  const who = account.value?.toLowerCase();
  const mine = job.commits.find((c) => c.solver.toLowerCase() === who);
  const revealed = job.reveals.find((r) => r.solver.toLowerCase() === who);

  if (phase === "finalized") return (
    <section class="panel"><h2>This job is finalized</h2>
      <p>
        <Address value={job.finalized!.recipient} /> was credited {qmsAmount(job.finalized!.reward + job.finalized!.forfeited)}.{" "}
        <Tx hash={job.finalized!.tx} label="View transaction" />
      </p>
    </section>
  );
  if (phase === "ended") return (
    <section class="panel"><h2>Finalize</h2>
      <p>
        The reveal phase is over. Anyone can finalize the job, which credits the reward
        to {job.best ? "the best solver" : "the client, because nobody revealed"}.
      </p>
      <TxButton label="Finalize job" onDone={addReceipt}
        call={() => ({ address: ADDRESS.v2, abi: boardAbi, functionName: "finalize", args: [job.id] })} />
    </section>
  );
  if (revealed) return <section class="panel"><h2>You revealed</h2><p>Your energy is <b class="mono">{minus(String(revealed.energy))}</b>. Your bond can be withdrawn.</p></section>;
  if (mine) return (
    <section class="panel"><h2>Reveal your solution</h2>
      <p>You committed. {phase === "commit" ? `Revealing opens at ${dateTime(job.commitDeadline)}.` : `Reveal before ${dateTime(job.revealDeadline)} to get your bond back.`}</p>
      <RevealSteps job={job} mine={mine} />
    </section>
  );
  if (phase === "reveal") return (
    <section class="panel"><h2>Reveal phase</h2><p>New commits are closed. If you committed, connect the same account to reveal.</p>
      {!who && <ConnectButton />}
    </section>
  );
  return (
    <section class="panel"><h2>Solve and commit</h2>
      <Solve job={job} found={found} onFound={setFound} />
      {found && <CommitSteps job={job} found={found} />}
    </section>
  );
}

export function JobDetail({ id }: { id: string }) {
  useEffect(() => { void refreshJobs(); }, [id]);
  const job = jobs.value?.find((j) => String(j.id) === id);
  if (!job) return (
    <>
      <p class="back"><a href="#/jobs">Job board</a></p>
      <h1>Job {id}</h1>
      {jobsError.value ? <Notice tone="error" retry={refreshJobs}>The job could not be loaded. {jobsError.value}</Notice>
        : <p class="muted">{jobs.value ? "This job was not found. A new job can take a few seconds to appear." : "Reading the job from the chain…"}</p>}
    </>
  );
  const tour = job.cities && job.best && decodeTour(job.best.bits, job.cities.length);
  return (
    <>
      <p class="back"><a href="#/jobs">Job board</a></p>
      <header class="page-head"><div>
        <h1>Job {String(job.id)} <PhaseTag job={job} /></h1>
        <p>{KINDS[job.kind]} with {job.n} variables. {timeLeft(job, chainNow.value)}</p>
      </div></header>
      <Credit />
      <div class={job.cities ? "split" : ""}>
        {job.cities && (
          <figure><TourMap cities={job.cities} tour={tour ?? null} />
            <figcaption>{tour ? "Best revealed tour." : "No valid tour revealed yet."} Cities come from the client's description, which the contract does not check.</figcaption>
          </figure>
        )}
        <div>
          <dl class="facts">
            <Fact label="Reward">{qmsAmount(job.reward)}</Fact>
            <Fact label="Bond">{qmsAmount(job.bond)}</Fact>
            <Fact label="Best energy">{job.best ? <><span class="mono">{minus(String(job.best.energy))}</span><small><Meaning job={job} {...job.best} /></small></> : "None yet"}</Fact>
            <Fact label="Best solver">{job.best ? <Address value={job.best.solver} /> : "None yet"}</Fact>
            <Fact label="Commit until">{dateTime(job.commitDeadline)}</Fact>
            <Fact label="Reveal until">{dateTime(job.revealDeadline)}</Fact>
            <Fact label="Client"><Address value={job.client} /></Fact>
            <Fact label="Posted in"><Tx hash={job.tx} /></Fact>
          </dl>
          <Actions job={job} />
        </div>
      </div>
      <section>
        <h2>Solvers</h2>
        {!job.commits.length && <p class="muted">No commits yet.</p>}
        <ul class="solvers">
          {job.commits.map((c) => {
            const r = job.reveals.find((x) => x.order === c.order);
            return (
              <li key={String(c.order)}>
                <Address value={c.solver} />
                <span>{r ? <span class="mono">{minus(String(r.energy))}</span> : "Not revealed"}</span>
                <span class="links"><Tx hash={c.tx} label="Commit" />{r && <Tx hash={r.tx} label="Reveal" />}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
