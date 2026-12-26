// SENDS TRANSACTIONS. Deploys BestKnownBoard and submits the solutions in research/miner-gap.json.
//   node scripts/blocks/board.ts deploy [--force]
//   node scripts/blocks/board.ts submit
// Every hash is saved before its transaction is sent, so an interrupted run never sends one twice.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { encodeFunctionData, formatEther, keccak256, type Abi, type Hex } from "viem";
import { connect, qms, retry, root, run } from "../chain.ts";
import { artifactV2 } from "../v2/flow.ts";
import { energyOf, packBits } from "../../shared/block-qubo.ts";
import { loadBlock } from "./cache.ts";

interface Submission { tx: Hex; energy: string; gasUsed?: number }
interface BoardRecord {
  chainId: number; address?: Hex; deployTx?: Hex; deployBlock?: number; deployGas?: number; abi: unknown;
  submissions: Record<string, Submission>;
}
type Context = Awaited<ReturnType<typeof connect>>;

// With RPC_URL set (a rehearsal on another node), results go to a separate, git-ignored file.
const name = `deployments/${process.env.RPC_URL ? "local" : "qms-testnet"}-bestknown.json`;
const load = (): BoardRecord | null => (existsSync(root(name)) ? JSON.parse(readFileSync(root(name), "utf8")) : null);
const save = (record: BoardRecord) => writeFileSync(root(name), JSON.stringify(record, null, 2) + "\n");

async function firstNonce({ pub, account }: Context) {
  const [mined, pending] = await Promise.all((["latest", "pending"] as const).map((blockTag) =>
    pub.getTransactionCount({ address: account.address, blockTag })));
  if (mined !== pending) throw new Error("the account has pending transactions; wait for them or check the explorer first");
  return mined;
}

/** Signs, records the hash, then sends. */
async function send({ pub, wallet, account }: Context, tx: { to?: Hex; data: Hex }, nonce: number, onHash: (hash: Hex) => void) {
  const estimate = await retry(() => pub.estimateGas({ account, ...tx }));
  const request = await wallet.prepareTransactionRequest({ ...tx, gas: (estimate * 12n) / 10n, nonce });
  const signed = await wallet.signTransaction(request);
  const hash = keccak256(signed);
  onHash(hash);
  await pub.sendRawTransaction({ serializedTransaction: signed });
  return hash;
}

async function receiptOf({ pub }: Context, hash: Hex) {
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 }).catch(() => {
    throw new Error(`no receipt for ${hash}. Look it up on the explorer before doing anything else.`);
  });
  if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
  return receipt;
}

async function requireBalance({ pub, account }: Context, gas: bigint) {
  const [balance, price] = await Promise.all([pub.getBalance({ address: account.address }), pub.getGasPrice()]);
  console.log(`account ${account.address}, balance ${formatEther(balance)} QMS, expected cost ${formatEther(gas * price)} QMS`);
  if (balance < 5n * gas * price) throw new Error("the balance is low");
}

async function deploy(force: boolean) {
  const existing = load();
  if (existing?.address && !force) throw new Error(`${name} already has a contract at ${existing.address}. Pass --force to deploy another one.`);
  if (existing?.deployTx && !existing.address && !force)
    throw new Error(`${name} has an unconfirmed deployment, ${existing.deployTx}. Check it on the explorer first.`);
  const { abi, bytecode } = artifactV2(root("bestknown/out/BestKnownBoard.sol/BestKnownBoard.json"));
  const ctx = await connect();
  await requireBalance(ctx, 1_000_000n);
  const record: BoardRecord = { chainId: qms.id, abi, submissions: {} };
  const hash = await send(ctx, { data: bytecode }, await firstNonce(ctx), (h) => { record.deployTx = h; save(record); });
  console.log(`deploy tx: ${hash}`);
  const receipt = await receiptOf(ctx, hash);
  Object.assign(record, { address: receipt.contractAddress!, deployBlock: Number(receipt.blockNumber), deployGas: Number(receipt.gasUsed) });
  save(record);
  console.log(`  BestKnownBoard at ${record.address}, block ${receipt.blockNumber}, gas ${receipt.gasUsed}`);
}

async function submit() {
  const record = load();
  if (!record?.address) throw new Error(`${name} has no contract; deploy it first`);
  const { rows } = JSON.parse(readFileSync(root("research/miner-gap.json"), "utf8")) as { rows: { block: number; energy: string; bits: string }[] };
  const todo = rows.filter((r) => !record.submissions[r.block]);
  for (const { block, energy, bits } of todo)
    if (energyOf((await loadBlock(block)).instance, bits) !== BigInt(energy)) throw new Error(`block ${block}: the saved energy is wrong`);

  const ctx = await connect();
  if (todo.length) {
    await requireBalance(ctx, BigInt(todo.length) * 60_000n);
    let nonce = await firstNonce(ctx);
    for (const { block, energy, bits } of todo) {
      const data = encodeFunctionData({ abi: record.abi as Abi, functionName: "submit", args: [BigInt(block), packBits(bits), BigInt(energy)] });
      await send(ctx, { to: record.address, data }, nonce++, (tx) => { record.submissions[block] = { tx, energy }; save(record); });
    }
  }
  // Also completes submissions that an earlier run sent but did not see mined.
  const results = await Promise.allSettled(Object.entries(record.submissions).filter(([, s]) => s.gasUsed === undefined).map(async ([block, s]) => {
    s.gasUsed = Number((await receiptOf(ctx, s.tx)).gasUsed);
    save(record);
    console.log(`block ${block}: ${s.tx}, gas ${s.gasUsed}`);
  }));
  const failed = results.filter((r) => r.status === "rejected");
  for (const { reason } of failed) console.error(reason.message);
  if (failed.length) throw new Error(`${failed.length} submissions are not confirmed`);
  console.log(`${Object.keys(record.submissions).length} submissions confirmed`);
}

run(async () => {
  const [command, ...flags] = process.argv.slice(2);
  if (command === "deploy") await deploy(flags.includes("--force"));
  else if (command === "submit") await submit();
  else throw new Error("usage: board.ts deploy [--force] | submit");
});
