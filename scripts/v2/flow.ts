// One function per on-chain step, shared by the testnet scripts and the local rehearsal test.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  encodeAbiParameters, encodeFunctionData, keccak256, parseEventLogs,
  type Abi, type Account, type Address, type Chain, type Hex, type PublicClient, type TransactionReceipt, type Transport,
  type WalletClient,
} from "viem";
import { retry, root } from "../chain.ts";
import { pack, type Qubo } from "./qubo.ts";

export const TX_GAS_CAP = 16_777_216n; // EIP-7825

export interface Context {
  pub: PublicClient<Transport, Chain>;
  wallet: WalletClient<Transport, Chain, Account>;
  account: Account;
}
export interface Artifact { abi: Abi; bytecode: Hex; deployedBytecode: Hex }
export interface Secret {
  chainId: number; contract: Address; jobId: string; account: Address; bits: string; salt: Hex; hash: Hex;
}

export function artifactV2(path = root("v2/out/UsefulWorkBoardV2.sol/UsefulWorkBoardV2.json")): Artifact {
  const json = JSON.parse(readFileSync(path, "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object, deployedBytecode: json.deployedBytecode.object };
}

export const commitHash = (jobId: bigint, bits: bigint, salt: Hex, account: Address): Hex =>
  keccak256(encodeAbiParameters(
    [{ type: "uint256" }, { type: "uint256" }, { type: "bytes32" }, { type: "address" }], [jobId, bits, salt, account]));

export const chainTime = async (pub: Context["pub"]) => (await pub.getBlock({ blockTag: "latest" })).timestamp;

/** Waits until the latest block's timestamp reaches `target`. Never looks at the local clock. */
export async function waitForChainTime(pub: Context["pub"], target: bigint, pollMs = 3000, stallMs = 300_000) {
  let last = -1n;
  let stalled = 0;
  for (;;) {
    const now = await retry(() => chainTime(pub));
    if (now >= target) return;
    stalled = now > last ? 0 : stalled + pollMs;
    if (stalled > stallMs) throw new Error(`the chain has not produced a block for ${stallMs / 1000}s`);
    if (now > last) last = now;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

const secretsDir = () => root(".secrets");
const secretPath = (chainId: number, contract: Address, jobId: bigint, account: Address) =>
  `${secretsDir()}/${chainId}-${contract}-${jobId}-${account}.json`.toLowerCase().replace(secretsDir().toLowerCase(), secretsDir());

/**
 * Writes bits and a new random salt to .secrets/ before anything is sent. An existing file is
 * reused, never overwritten: its salt may belong to a commit that is already on chain.
 */
export function saveSecret(chainId: number, contract: Address, jobId: bigint, account: Address, bits: bigint): Secret {
  const path = secretPath(chainId, contract, jobId, account);
  if (existsSync(path)) {
    const saved = loadSecret(chainId, contract, jobId, account);
    if (saved.bits !== String(bits)) throw new Error(`${path} already holds a different solution for this job`);
    return saved;
  }
  const salt: Hex = `0x${randomBytes(32).toString("hex")}`;
  const secret: Secret = {
    chainId, contract, jobId: String(jobId), account, bits: String(bits), salt, hash: commitHash(jobId, bits, salt, account),
  };
  mkdirSync(secretsDir(), { recursive: true });
  writeFileSync(path, JSON.stringify(secret, null, 2) + "\n", { flag: "wx" });
  return secret;
}

export function loadSecret(chainId: number, contract: Address, jobId: bigint, account: Address): Secret {
  return JSON.parse(readFileSync(secretPath(chainId, contract, jobId, account), "utf8"));
}

export class Board {
  // The nonce is counted here, because a load-balanced RPC may still report an old one.
  private nonce: number | undefined;
  readonly ctx: Context;
  readonly abi: Abi;
  readonly log: (line: string) => void;
  address!: Address;

  constructor(ctx: Context, abi: Abi, address?: Address, log: (line: string) => void = console.log) {
    this.ctx = ctx;
    this.abi = abi;
    this.log = log;
    if (address) this.address = address;
  }

  private async send(label: string, tx: { to?: Address; data: Hex; value?: bigint }, onHash?: (hash: Hex) => void): Promise<TransactionReceipt> {
    const { pub, wallet, account } = this.ctx;
    this.nonce ??= await pub.getTransactionCount({ address: account.address, blockTag: "pending" });
    // Only the estimate is retried, so a transaction is never sent twice.
    const estimate = await retry(() => pub.estimateGas({ account, ...tx }));
    const padded = (estimate * 12n) / 10n;
    const hash = await wallet.sendTransaction({ ...tx, gas: padded > TX_GAS_CAP ? TX_GAS_CAP : padded, nonce: this.nonce });
    this.nonce++;
    this.log(`${label} tx: ${hash}`);
    onHash?.(hash);
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== "success") throw new Error(`${label} transaction reverted`);
    this.log(`  mined in block ${receipt.blockNumber}, gas ${receipt.gasUsed}`);
    return receipt;
  }

  private async call(functionName: string, args: unknown[], value?: bigint, onHash?: (hash: Hex) => void) {
    return this.send(functionName, { to: this.address, data: encodeFunctionData({ abi: this.abi, functionName, args }), value }, onHash);
  }

  private event<T>(receipt: TransactionReceipt, eventName: string): T {
    const [event] = parseEventLogs({ abi: this.abi, logs: receipt.logs, eventName });
    if (!event) throw new Error(`${eventName} event not found`);
    return (event as unknown as { args: T }).args;
  }

  async deploy(bytecode: Hex, onHash?: (hash: Hex) => void) {
    const receipt = await this.send("deploy", { data: bytecode }, onHash);
    this.address = receipt.contractAddress!;
    this.log(`  UsefulWorkBoardV2 at ${this.address}`);
    return receipt;
  }

  async postJob(job: {
    qubo: Qubo; kind: number; reward: bigint; bond: bigint; commitSeconds: bigint; revealSeconds: bigint; meta: Hex;
  }, onHash?: (hash: Hex) => void) {
    const commitDeadline = (await chainTime(this.ctx.pub)) + job.commitSeconds;
    const revealDeadline = commitDeadline + job.revealSeconds;
    const receipt = await this.call("postJob",
      [pack(job.qubo), job.qubo.n, commitDeadline, revealDeadline, job.bond, job.kind, job.meta], job.reward, onHash);
    const { jobId } = this.event<{ jobId: bigint }>(receipt, "JobPosted");
    return { receipt, jobId, commitDeadline, revealDeadline };
  }

  /** Saves the salt first, then commits. */
  async commit(jobId: bigint, bits: bigint, bond: bigint, onHash?: (hash: Hex) => void) {
    const secret = saveSecret(this.ctx.pub.chain.id, this.address, jobId, this.ctx.account.address, bits);
    return this.call("commit", [jobId, secret.hash], bond, onHash);
  }

  /** Reads the saved secret, waits for the reveal phase on chain, then reveals. */
  async reveal(jobId: bigint, commitDeadline: bigint, onHash?: (hash: Hex) => void, pollMs?: number) {
    const secret = loadSecret(this.ctx.pub.chain.id, this.address, jobId, this.ctx.account.address);
    this.log(`waiting for chain time ${commitDeadline} (reveal phase)`);
    await waitForChainTime(this.ctx.pub, commitDeadline, pollMs);
    const receipt = await this.call("reveal", [jobId, BigInt(secret.bits), secret.salt], undefined, onHash);
    return { receipt, ...this.event<{ energy: bigint; isBest: boolean }>(receipt, "Revealed") };
  }

  async finalize(jobId: bigint, revealDeadline: bigint, onHash?: (hash: Hex) => void, pollMs?: number) {
    this.log(`waiting for chain time ${revealDeadline} (finalize phase)`);
    await waitForChainTime(this.ctx.pub, revealDeadline, pollMs);
    const receipt = await this.call("finalize", [jobId], undefined, onHash);
    return { receipt, ...this.event<{ recipient: Address; reward: bigint; forfeitedBonds: bigint }>(receipt, "Finalized") };
  }

  async withdraw(onHash?: (hash: Hex) => void) {
    const receipt = await this.call("withdraw", [], undefined, onHash);
    return { receipt, ...this.event<{ amount: bigint }>(receipt, "Withdrawn") };
  }

  read<T>(functionName: string, args: unknown[] = [], blockNumber?: bigint): Promise<T> {
    return retry(() => this.ctx.pub.readContract({ address: this.address, abi: this.abi, functionName, args, blockNumber })) as Promise<T>;
  }
}
