// Salt and bits of a commitment. Same fields as the files the repo's scripts write to .secrets/.
import { bytesToHex, encodeAbiParameters, keccak256, type Address, type Hex } from "viem";
import { ADDRESS, qms } from "./chain.ts";

export interface Secret {
  chainId: number; contract: string; jobId: string; account: string; bits: string; salt: Hex; hash: Hex;
}

export const commitHash = (jobId: bigint, bits: bigint, salt: Hex, account: Address): Hex =>
  keccak256(encodeAbiParameters(
    [{ type: "uint256" }, { type: "uint256" }, { type: "bytes32" }, { type: "address" }], [jobId, bits, salt, account]));

const key = (jobId: bigint | string, account: string) => `qms-secret:${qms.id}:${ADDRESS.v2}:${jobId}:${account}`.toLowerCase();

export function storedSecrets(jobId: bigint, account: string): Secret[] {
  try { return JSON.parse(localStorage.getItem(key(jobId, account)) ?? "[]") as Secret[]; } catch { return []; }
}

/** Adds to the stored list and never replaces an entry: an older one may belong to a commit on chain. */
export function storeSecret(secret: Secret) {
  const list = storedSecrets(BigInt(secret.jobId), secret.account);
  if (list.some((s) => s.hash === secret.hash)) return;
  const name = key(secret.jobId, secret.account);
  const text = JSON.stringify([...list, secret]);
  try { localStorage.setItem(name, text); } catch { /* checked below */ }
  if (localStorage.getItem(name) !== text) throw new Error("The browser did not save the salt. Allow site storage, then try again.");
}

export function createSecret(jobId: bigint, bits: bigint, account: Address): Secret {
  const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  return {
    chainId: qms.id, contract: ADDRESS.v2, jobId: String(jobId), account, bits: String(bits), salt,
    hash: commitHash(jobId, bits, salt, account),
  };
}

export function downloadSecret(secret: Secret) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(secret, null, 2) + "\n"], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `qms-job-${secret.jobId}-${secret.account.slice(0, 8).toLowerCase()}-${secret.hash.slice(2, 8)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Checks a backup file against the commitment it is needed for. */
export function parseSecret(text: string, jobId: bigint, account: Address, expected: Hex): Secret {
  let s: Secret;
  try { s = JSON.parse(text) as Secret; } catch { throw new Error("This file is not a backup file: it is not valid JSON."); }
  if (!s || typeof s !== "object" || !/^\d+$/.test(s.bits) || !/^0x[0-9a-f]{64}$/i.test(s.salt))
    throw new Error("This file is not a backup file: bits or salt is missing.");
  if (String(s.jobId) !== String(jobId)) throw new Error(`This backup is for job ${s.jobId}, not job ${jobId}.`);
  if (String(s.account).toLowerCase() !== account.toLowerCase()) throw new Error(`This backup belongs to another account, ${s.account}.`);
  if (commitHash(jobId, BigInt(s.bits), s.salt, account) !== expected)
    throw new Error("This backup does not match your commitment on chain.");
  return { ...s, hash: expected };
}
