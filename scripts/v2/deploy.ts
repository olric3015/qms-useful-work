// SENDS A TRANSACTION. Deploys UsefulWorkBoardV2 to QMS testnet with PRIVATE_KEY from .env.
// Refuses to run if a testnet deployment is already recorded, unless --force is passed.
import { formatEther } from "viem";
import { connect, qms, run } from "../chain.ts";
import { Board, artifactV2 } from "./flow.ts";
import { assertNotDeployed, saveRecord, type DeploymentRecord } from "./record.ts";

run(async () => {
  if (!process.argv.includes("--force")) assertNotDeployed();
  const { abi, bytecode } = artifactV2();
  const ctx = await connect();
  console.log(`account ${ctx.account.address}, balance ${formatEther(await ctx.pub.getBalance({ address: ctx.account.address }))} QMS`);
  const record: DeploymentRecord = { chainId: qms.id, abi, jobs: {} };
  const board = new Board(ctx, abi);
  const receipt = await board.deploy(bytecode, (hash) => { record.deployTx = hash; });
  record.address = board.address;
  record.deployBlock = Number(receipt.blockNumber);
  saveRecord(record);
});
