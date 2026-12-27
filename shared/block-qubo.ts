// QUBOs of QMS blocks: download, parsing, exact energies and bit packing.
// Runs in Node and in browsers. Do not use Node-only APIs in this folder.

export const EXPLORER = "https://testnet.qmsscan.io";
export const SIZE = 1024;

/** Solution of a block's miner. `solution` is a string of '0' and '1'; character i is x_i. */
export interface BlockInfo { block: number; solution: string; objective: bigint }
/** Symmetric matrix. `values` is the lower triangle, column by column: q[i][j] for j <= i. */
export interface Instance { n: number; values: BigInt64Array }
export interface BlockQubo extends BlockInfo { instance: Instance }

export const infoUrl = (block: number, base = EXPLORER) => `${base}/v1/blocks/${block}/qubo`;
export const instanceUrl = (block: number, base = EXPLORER) => `${infoUrl(block, base)}/instance`;

/** Position of q[i][j] in Instance.values, for j <= i. */
export const at = (n: number, i: number, j: number) => j * n - (j * (j - 1)) / 2 + (i - j);

export function checkBits(bits: string, n = SIZE): string {
  if (bits.length !== n) throw new Error(`expected ${n} bits, got ${bits.length}`);
  if (!/^[01]*$/.test(bits)) throw new Error("bits must contain only 0 and 1");
  return bits;
}

export function parseInfo(json: unknown, block: number): BlockInfo {
  const { block_number, problem_size, solution, objective_value } = json as Record<string, unknown>;
  if (block_number !== block) throw new Error(`block ${block}: the answer is for block ${block_number}`);
  if (problem_size !== SIZE) throw new Error(`block ${block}: problem_size is ${problem_size}, expected ${SIZE}`);
  if (typeof solution !== "string") throw new Error(`block ${block}: solution is missing`);
  if (typeof objective_value !== "string" || !/^-?\d+$/.test(objective_value))
    throw new Error(`block ${block}: objective_value is not a decimal string`);
  return { block, solution: checkBits(solution), objective: BigInt(objective_value) };
}

/**
 * Parses a Matrix Market file, "array integer symmetric". The explorer serves it gzip-compressed, but
 * a proxy may already have decompressed it, so the first bytes decide.
 */
export async function parseInstance(bytes: Uint8Array<ArrayBuffer>, size = SIZE): Promise<Instance> {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return parseMatrix(new TextDecoder().decode(bytes), size);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return parseMatrix(await new Response(stream).text(), size);
}

export function parseMatrix(text: string, size = SIZE): Instance {
  const lines = text.split("\n");
  if (!/^%%MatrixMarket matrix array integer symmetric\s*$/i.test(lines[0]))
    throw new Error(`unexpected Matrix Market header: ${lines[0].slice(0, 80)}`);
  let k = 1;
  while (k < lines.length && (lines[k].startsWith("%") || !lines[k].trim())) k++;
  const dimensions = (lines[k++] ?? "").trim();
  if (dimensions !== `${size} ${size}`) throw new Error(`matrix size is "${dimensions.slice(0, 80)}", expected "${size} ${size}"`);

  const values = new BigInt64Array((size * (size + 1)) / 2);
  let count = 0;
  for (; k < lines.length; k++) {
    const line = lines[k].trim();
    if (!line) continue;
    if (!/^-?\d+$/.test(line)) throw new Error(`matrix value ${count} is not an integer: ${line.slice(0, 80)}`);
    if (count < values.length) {
      const value = BigInt(line);
      if (BigInt.asIntN(64, value) !== value) throw new Error(`matrix value ${count} does not fit int64`);
      values[count] = value;
    }
    count++;
  }
  if (count !== values.length) throw new Error(`matrix has ${count} values, expected ${values.length}`);
  return { n: size, values };
}

async function download(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

/** Downloads and checks one block. The CLI uses a cached version of this. */
export async function fetchBlock(block: number, base = EXPLORER): Promise<BlockQubo> {
  const [info, gzip] = await Promise.all([
    download(infoUrl(block, base)).then((r) => r.json()),
    download(instanceUrl(block, base)).then((r) => r.arrayBuffer()),
  ]);
  return { ...parseInfo(info, block), instance: await parseInstance(new Uint8Array(gzip)) };
}

const setBits = (bits: string) => Array.from(bits, (c, i) => (c === "1" ? i : -1)).filter((i) => i >= 0);

/** x'Qx over the full symmetric matrix, exact. */
export function energyOf({ n, values }: Instance, bits: string): bigint {
  const set = setBits(checkBits(bits, n));
  let diagonal = 0n;
  let pairs = 0n;
  for (let a = 0; a < set.length; a++) {
    const start = at(n, set[a], set[a]) - set[a];
    diagonal += values[start + set[a]];
    for (let b = a + 1; b < set.length; b++) pairs += values[start + set[b]];
  }
  return diagonal + 2n * pairs;
}

/**
 * Float64 version of energyOf for scoring many solutions. Each result is within `margin` of the
 * exact energy: n additions per column and n columns, each rounding by at most 2^-53 relative.
 */
export function fastEnergy({ n, values }: Instance): { energy: (bits: string) => number; margin: number } {
  const q = Float64Array.from(values, Number);
  let size = 0;
  for (const v of q) size += 2 * Math.abs(v);
  const energy = (bits: string) => {
    const set = setBits(checkBits(bits, n));
    let total = 0;
    for (let a = 0; a < set.length; a++) {
      const start = at(n, set[a], set[a]) - set[a];
      let pairs = 0;
      for (let b = a + 1; b < set.length; b++) pairs += q[start + set[b]];
      total += q[start + set[a]] + 2 * pairs;
    }
    return total;
  };
  return { energy, margin: (2 * n + 4) * 2 ** -52 * size };
}

/** Exact energy change of flipping each single bit. */
export function flipDeltas({ n, values }: Instance, bits: string): bigint[] {
  const set = setBits(checkBits(bits, n));
  return Array.from({ length: n }, (_, i) => {
    let others = 0n;
    for (const j of set) if (j !== i) others += values[i > j ? at(n, i, j) : at(n, j, i)];
    const on = values[at(n, i, i)] + 2n * others;
    return bits[i] === "1" ? -on : on;
  });
}

export const improvingFlips = (instance: Instance, bits: string) =>
  flipDeltas(instance, bits).filter((d) => d < 0n).length;

export type Words = [bigint, bigint, bigint, bigint];

/** x_i is bit (i % 256) of word (i / 256), as BestKnownBoard expects. */
export function packBits(bits: string): Words {
  checkBits(bits);
  const words: Words = [0n, 0n, 0n, 0n];
  for (const i of setBits(bits)) words[i >> 8] |= 1n << BigInt(i & 255);
  return words;
}

export function unpackBits(words: readonly bigint[]): string {
  if (words.length !== SIZE / 256) throw new Error(`expected ${SIZE / 256} words, got ${words.length}`);
  return words.map((w) => w.toString(2).padStart(256, "0").split("").reverse().join("")).join("");
}

/** How much lower `energy` is than `reference`, in percent of |reference|. */
export const improvementPercent = (reference: bigint, energy: bigint) =>
  (Number(reference - energy) / Math.abs(Number(reference))) * 100;
