import { BaseError, ContractFunctionRevertedError } from "viem";

const REVERTS: Record<string, string> = {
  InvalidN: "The number of variables must be between 2 and 172.",
  InvalidMatrixLength: "The matrix does not match the number of variables.",
  InvalidKind: "Unknown problem type.",
  InvalidDeadlines: "The commit deadline has already passed. Try again.",
  MetaTooLong: "The job description is longer than 4096 bytes.",
  NoReward: "The reward must be more than zero.",
  MatrixStoreFailed: "The contract could not store the matrix.",
  UnknownJob: "This job does not exist.",
  CommitPhaseOver: "The commit phase is over.",
  NotRevealPhase: "The reveal phase is not open.",
  RevealPhaseNotOver: "The reveal phase is still open.",
  WrongBond: "The amount sent does not equal the bond.",
  AlreadyCommitted: "This account has already committed to this job.",
  NoCommitment: "This account has no commitment for this job.",
  AlreadyRevealed: "This account has already revealed.",
  HashMismatch: "The salt and bits do not match your commitment.",
  InvalidBits: "The solution uses variables the job does not have.",
  AlreadyFinalized: "This job is already finalized.",
  NothingToWithdraw: "This account has nothing to withdraw.",
  PaymentFailed: "The account rejected the payment.",
  BlockNotInPast: "Solutions can only be submitted for past blocks.",
};

export function errorText(error: unknown): string {
  const chain: unknown[] = [];
  for (let e = error; e && chain.length < 12; e = (e as { cause?: unknown }).cause) chain.push(e);

  for (const e of chain) {
    if ((e as { code?: unknown }).code === 4001 || (e as Error).name === "UserRejectedRequestError")
      return "You rejected the request in your wallet. Nothing was sent.";
    if ((e as { code?: unknown }).code === -32002) return "Your wallet already has a request open. Open the wallet to continue.";
  }
  for (const e of chain)
    if (e instanceof ContractFunctionRevertedError) {
      const name = e.data?.errorName;
      if (name) return REVERTS[name] ?? `The contract rejected this: ${name}.`;
    }
  const all = chain.map((e) => String((e as Error).message ?? e)).join("\n");
  if (/insufficient funds|exceeds the balance|exceeds balance/i.test(all))
    return "This account does not have enough QMS for the amount and the gas. The faucet gives out test QMS.";
  if (/gas required exceeds|exceeds.*gas (limit|cap)|out of gas/i.test(all))
    return "This transaction needs more gas than QMS allows in one transaction (16,777,216).";
  if (chain.some((e) => ["HttpRequestError", "TimeoutError"].includes((e as Error).name)))
    return "The QMS testnet RPC did not answer. Try again in a moment.";
  if (/Failed to fetch|NetworkError|Load failed/i.test(all)) return "The network request failed. Check your connection and try again.";
  if (/answered 429/.test(all)) return "The explorer is limiting requests. Wait a minute and try again.";
  if (error instanceof BaseError) return error.shortMessage;
  return (error as Error)?.message || "Something went wrong.";
}
