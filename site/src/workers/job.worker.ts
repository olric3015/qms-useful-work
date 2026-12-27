// Solves job board QUBOs: tours for TSP jobs with known cities, and annealing for everything.
import { energyOf, localSearch, solveTsp, tsp, type Point } from "../../../scripts/v2/qubo.ts";

export interface JobRequest { n: number; q: number[]; cities: Point[] | null; seconds: number }
export type JobReply =
  | { type: "progress"; elapsedMs: number; energy: string | null }
  | { type: "done"; bits: string; energy: string }
  | { type: "error"; message: string };

const reply = (message: JobReply) => (self as unknown as Worker).postMessage(message);

self.onmessage = ({ data: { n, q, cities, seconds } }: MessageEvent<JobRequest>) => {
  try {
    const exact = q.map(BigInt);
    const began = performance.now();
    let best: { bits: bigint; energy: bigint } | null = null;
    // Always scored with the job's own matrix, because the cities in meta may not match it.
    const offer = (bits: bigint) => {
      const energy = energyOf(exact, n, bits);
      if (!best || energy < best.energy) best = { bits, energy };
    };
    const problem = cities && tsp(cities);
    for (let seed = 1; ; seed++) {
      if (problem) offer(solveTsp(problem, { restarts: 10, seed }).bits);
      offer(localSearch({ n, q }, { restarts: 1, seed }).bits);
      const elapsedMs = performance.now() - began;
      reply({ type: "progress", elapsedMs, energy: String(best!.energy) });
      if (elapsedMs >= seconds * 1000) break;
    }
    reply({ type: "done", bits: String(best!.bits), energy: String(best!.energy) });
  } catch (error) {
    reply({ type: "error", message: String((error as Error).message ?? error) });
  }
};
