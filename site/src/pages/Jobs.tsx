import { useEffect, useState } from "preact/hooks";
import { Energy, Notice, TxButton } from "../components/ui.tsx";
import { TourMap } from "../components/TourMap.tsx";
import { decodeTour } from "../../../scripts/v2/qubo.ts";
import { ADDRESS, boardAbi, chainNow, client } from "../lib/chain.ts";
import { duration, qmsAmount } from "../lib/format.ts";
import { KINDS, PHASE_LABEL, addReceipt, jobs, jobsError, phaseOf, refreshJobs, type Job } from "../lib/jobs.ts";
import { account } from "../lib/wallet.ts";

const PAGE = 20;

export function PhaseTag({ job }: { job: Job }) {
  const phase = phaseOf(job, chainNow.value);
  return <span class={`tag ${phase}`}>{PHASE_LABEL[phase]}</span>;
}
export function timeLeft(job: Job, now: number): string {
  const phase = phaseOf(job, now);
  if (phase === "commit") return `${duration(job.commitDeadline - now)} left to commit`;
  if (phase === "reveal") return `${duration(job.revealDeadline - now)} left to reveal`;
  return phase === "ended" ? "Ready to finalize" : "";
}
export const bestTour = (job: Job) => (job.cities && job.best ? decodeTour(job.best.bits, job.cities.length) : null);

/** Rewards and returned bonds stay in the contract until their owner withdraws them. */
export function Credit() {
  const [credit, setCredit] = useState<bigint | null>(null);
  const who = account.value;
  const load = () => {
    if (who) client.readContract({ address: ADDRESS.v2, abi: boardAbi, functionName: "creditOf", args: [who] }).then(setCredit, () => setCredit(null));
  };
  useEffect(() => { setCredit(null); load(); }, [who, jobs.value]);
  if (!who || !credit) return null;
  return (
    <div class="notice info">
      <div>You can withdraw <b>{qmsAmount(credit)}</b> in rewards and returned bonds.</div>
      <TxButton label="Withdraw" call={() => ({ address: ADDRESS.v2, abi: boardAbi, functionName: "withdraw", args: [] })}
        onDone={(receipt) => { addReceipt(receipt); setCredit(0n); }} />
    </div>
  );
}

const JobCard = ({ job }: { job: Job }) => (
  <a class="job" href={`#/jobs/${job.id}`} data-job={String(job.id)}>
    <div class="job-map">
      {job.cities ? <TourMap cities={job.cities} tour={bestTour(job)} /> : <span class="mono">n={job.n}</span>}
    </div>
    <div class="job-main">
      <div class="job-title"><h2>Job {String(job.id)}</h2><PhaseTag job={job} /></div>
      <p class="muted">{KINDS[job.kind]}, {job.n} variables{job.cities && `, ${job.cities.length} cities`}</p>
      <p class="muted">{timeLeft(job, chainNow.value)}</p>
    </div>
    <dl>
      <div><dt>Reward</dt><dd>{qmsAmount(job.reward)}</dd></div>
      <div><dt>Bond</dt><dd>{qmsAmount(job.bond)}</dd></div>
      <div><dt>Best energy</dt><dd>{job.best ? <Energy value={job.best.energy} /> : <span class="mono">None yet</span>}</dd></div>
    </dl>
  </a>
);

export function Jobs() {
  const [shown, setShown] = useState(PAGE);
  useEffect(() => { void refreshJobs(); }, []);
  const list = jobs.value;
  return (
    <>
      <header class="page-head">
        <div>
          <h1>Job board</h1>
          <p>
            A client posts a problem and locks a reward. Solvers commit to a hidden solution with a bond, then reveal it.
            The lowest energy wins.
          </p>
        </div>
        <a class="button primary" href="#/jobs/new">Post a job</a>
      </header>
      <Credit />
      {jobsError.value && <Notice tone="error" retry={refreshJobs}>The job list could not be loaded. {jobsError.value}</Notice>}
      {!list && !jobsError.value && <p class="muted">Reading jobs from the chain…</p>}
      {list?.length === 0 && <p class="muted">No jobs yet. Post the first one.</p>}
      <div class="jobs">{list?.slice(0, shown).map((job) => <JobCard key={String(job.id)} job={job} />)}</div>
      {list && list.length > shown && <button type="button" class="quiet" onClick={() => setShown(shown + PAGE)}>Show more</button>}
    </>
  );
}
