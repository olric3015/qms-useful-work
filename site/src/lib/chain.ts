// Read-only chain access and contract addresses.
import { computed, signal } from "@preact/signals";
import { createPublicClient, defineChain, http, parseAbi, type Address, type Hex } from "viem";
import { EXPLORER } from "../../../shared/block-qubo.ts";

export { EXPLORER };
export const RPC = "https://rpc.testnet.qms.finance";
export const FAUCET = "https://faucet.testnet.qms.finance/";
export const GITHUB = "https://github.com/olric3015/qms-useful-work";
export const TX_GAS_CAP = 16_777_216n;

export const ADDRESS = {
  v2: "0xbbe0786558743304beee161a3936e9856b82ff52",
  v1: "0x90de35e40abdb111bf7ab277c6f85cd0fedc4de8",
  bestKnown: "0xe14bad0c735ca56783877563dd2a4d90e4a5fdcc",
} as const satisfies Record<string, Address>;

export const qms = defineChain({
  id: 19480,
  name: "QMS Testnet",
  nativeCurrency: { name: "QMS", symbol: "QMS", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
  blockExplorers: { default: { name: "QMS explorer", url: EXPLORER } },
  testnet: true,
});

export const client = createPublicClient({ chain: qms, transport: http(RPC, { retryCount: 2, timeout: 20_000 }) });

export const boardAbi = parseAbi([
  "function postJob(bytes packedQ, uint8 n, uint64 commitDeadline, uint64 revealDeadline, uint256 bond, uint8 kind, bytes meta) payable returns (uint256 jobId)",
  "function commit(uint256 jobId, bytes32 h) payable",
  "function reveal(uint256 jobId, uint256 bits, bytes32 salt)",
  "function finalize(uint256 jobId)",
  "function withdraw()",
  "struct JobView { address client; uint8 n; uint8 kind; bool finalized; uint64 commitDeadline; uint64 revealDeadline; uint64 commits; uint64 reveals; uint256 reward; uint256 bond; bytes packedQ; }",
  "function getJob(uint256 jobId) view returns (JobView v)",
  "function energyOf(uint256 jobId, uint256 bits) view returns (int256)",
  "function creditOf(address account) view returns (uint256)",
  "event JobPosted(uint256 indexed jobId, address indexed client, uint8 n, uint8 indexed kind, uint256 reward, uint256 bond, uint64 commitDeadline, uint64 revealDeadline, bytes meta)",
  "event Committed(uint256 indexed jobId, address indexed solver, uint64 order, bytes32 h)",
  "event Revealed(uint256 indexed jobId, address indexed solver, uint64 order, uint256 bits, int256 energy, bool isBest)",
  "event Finalized(uint256 indexed jobId, address indexed recipient, uint256 reward, uint256 forfeitedBonds)",
  "event Withdrawn(address indexed account, uint256 amount)",
  "error InvalidN()", "error InvalidMatrixLength()", "error InvalidKind()", "error InvalidDeadlines()",
  "error MetaTooLong()", "error NoReward()", "error MatrixStoreFailed()", "error UnknownJob()",
  "error CommitPhaseOver()", "error NotRevealPhase()", "error RevealPhaseNotOver()", "error WrongBond()",
  "error AlreadyCommitted()", "error NoCommitment()", "error AlreadyRevealed()", "error HashMismatch()",
  "error InvalidBits()", "error AlreadyFinalized()", "error NothingToWithdraw()", "error PaymentFailed()",
  "error Reentrancy()",
]);

export const bestKnownAbi = parseAbi([
  "function submit(uint64 qmsBlock, uint256[4] bits, int256 claimedEnergy)",
  "event Submitted(uint64 indexed qmsBlock, address indexed solver, uint256[4] bits, int256 claimedEnergy)",
  "error BlockNotInPast()",
]);

export const txUrl = (hash: Hex | string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (address: string) => `${EXPLORER}/address/${address}`;

// Phases depend on block timestamps, so countdowns follow the chain's clock and not the visitor's.
const tick = signal(Date.now());
const clockOffset = signal(0);
export const rpcDown = signal(false);
export const chainNow = computed(() => Math.floor((tick.value + clockOffset.value) / 1000));

async function syncClock() {
  if (document.hidden) return;
  try {
    const { timestamp } = await client.getBlock({ blockTag: "latest" });
    // Between blocks the local clock is ahead of the latest timestamp. Only a clock that is behind needs a fix.
    clockOffset.value = Math.max(0, Number(timestamp) * 1000 - Date.now());
    rpcDown.value = false;
  } catch {
    rpcDown.value = true;
  }
}

export function startClock() {
  void syncClock();
  setInterval(() => { tick.value = Date.now(); }, 1000);
  setInterval(syncClock, 20_000);
}

/** Timestamp of the latest block, for deadlines that go on chain. */
export const latestTimestamp = async () => (await client.getBlock({ blockTag: "latest" })).timestamp;
