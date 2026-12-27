import { useState } from "preact/hooks";
import { method, rows, summary } from "../../../research/miner-gap.json";
import { BitGrid, differences } from "../components/BitGrid.tsx";
import { GapChart } from "../components/GapChart.tsx";
import { Ext } from "../components/ui.tsx";
import verified from "../data/verified.json";
import { ADDRESS, FAUCET, GITHUB, addressUrl } from "../lib/chain.ts";
import { errorText } from "../lib/errors.ts";
import { percent } from "../lib/format.ts";
import { addNetwork } from "../lib/wallet.ts";

const { sample } = verified;
const { median, min, max } = summary.improvementPercent;
const CONTRACTS = [
  { name: "UsefulWorkBoardV2", address: ADDRESS.v2, text: "Job board with commit-reveal, bonds and up to 172 variables." },
  { name: "BestKnownBoard", address: ADDRESS.bestKnown, text: "Public log of solutions to the QUBOs of QMS blocks." },
  { name: "UsefulWorkBoard (v1)", address: ADDRESS.v1, text: "The first version, kept for reference." },
];

function AddNetwork() {
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const add = async () => {
    try { await addNetwork(); setMessage({ text: "QMS testnet is in your wallet.", failed: false }); }
    catch (error) { setMessage({ text: errorText(error), failed: true }); }
  };
  return (
    <>
      <div class="actions">
        <button type="button" class="primary" onClick={add}>Add QMS testnet</button>
        <Ext class="button quiet" href={FAUCET}>Get test QMS</Ext>
        <Ext class="button quiet" href={GITHUB}>GitHub</Ext>
      </div>
      {message && <p class={message.failed ? "tx-state error" : "tx-state"} role="status">{message.text}</p>}
    </>
  );
}

export const Home = () => (
  <>
    <section class="hero">
      <div>
        <h1>Hard to solve, cheap to verify.</h1>
        <p class="lede">
          This is an open test bed for useful work on QMS. Anyone can post an optimisation problem or search for a better
          answer to one. Finding a good answer takes real computation, while checking one is quick.
        </p>
        <AddNetwork />
      </div>
      <figure class="sample">
        <BitGrid bits={sample.found} reference={sample.miner} label={`Solution for block ${sample.block} as 1024 bits`} />
        <figcaption>
          Our solution for <a href={`#/blocks/${sample.block}`}>block {sample.block}</a>, one square per bit.
          The {differences(sample.miner, sample.found)} marked bits differ from the miner's.
        </figcaption>
      </figure>
    </section>

    <section class="result">
      <div>
        <h2>What we measured</h2>
        <p class="figure">{percent(median, 1)}</p>
        <p class="figure-label">median improvement over the miner's solution</p>
        <p>
          We took {rows.length} blocks spread evenly from block {rows[0].block} to {rows[rows.length - 1].block} and ran {method.seconds} seconds of tabu
          search on each, starting from the miner's solution. The energy was lower in every block: by {percent(min, 1)} at
          least and {percent(max, 1)} at most. These solutions are not proven to be optimal.
        </p>
        <p><Ext href={`${GITHUB}/blob/main/research/miner-gap.md`}>Method and full table</Ext></p>
      </div>
      <GapChart rows={rows} median={median} />
    </section>

    <section class="paths">
      <a href="#/jobs"><h2>Job board</h2><p>Post a problem with a reward, or solve one and claim it.</p></a>
      <a href="#/blocks"><h2>Best known</h2><p>Improve on the solution of any QMS block, in your browser.</p></a>
    </section>

    <section>
      <h2>Contracts</h2>
      <ul class="contracts">
        {CONTRACTS.map((c) => (
          <li key={c.address}><h3>{c.name}</h3><p>{c.text}</p><Ext class="mono" href={addressUrl(c.address)}>{c.address}</Ext></li>
        ))}
      </ul>
    </section>
  </>
);
