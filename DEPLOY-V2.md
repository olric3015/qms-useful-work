# V2 on QMS testnet

Testnet only (chain id 19480). The contract has not been audited.

## Current deployment

| | |
|---|---|
| V2 contract | [`0xbbe0786558743304beee161a3936e9856b82ff52`](https://testnet.qmsscan.io/address/0xbbe0786558743304beee161a3936e9856b82ff52) (source verified) |
| v1 contract | [`0x90de35e40abdb111bf7ab277c6f85cd0fedc4de8`](https://testnet.qmsscan.io/address/0x90de35e40abdb111bf7ab277c6f85cd0fedc4de8) (source verified) |
| Deployed | 2026-12-26, block 223763 |
| Compiler | solc 0.8.30, 200 optimizer runs, EVM version prague |
| `MAX_N` | 172 |

The ABI and all hashes are in [deployments/qms-testnet-v2.json](deployments/qms-testnet-v2.json).

### Demo job

Job 0: a 6-city TSP (n = 36), reward 0.001 QMS, bond 0.0001 QMS, 3-minute commit and reveal windows.
The on-chain energy, -65553, matched the off-chain helper.

| Step | Transaction | Block | Gas used |
|---|---|---:|---:|
| deploy | [`0xe8dae55a48daeeccf5c0e08474039e72c009bbaa28f09337748e162803d04b36`](https://testnet.qmsscan.io/tx/0xe8dae55a48daeeccf5c0e08474039e72c009bbaa28f09337748e162803d04b36) | 223763 | 1,330,729 |
| postJob | [`0x59dbfa1b54b43dad758d403e0a1c5cf8bd4505c59d46b918765be9d73c9237b9`](https://testnet.qmsscan.io/tx/0x59dbfa1b54b43dad758d403e0a1c5cf8bd4505c59d46b918765be9d73c9237b9) | 223766 | 773,278 |
| commit | [`0x065a01c9960173df559b54a88fa2e7deb3aff9726ffa4c95bcecab0252a26652`](https://testnet.qmsscan.io/tx/0x065a01c9960173df559b54a88fa2e7deb3aff9726ffa4c95bcecab0252a26652) | 223767 | 79,204 |
| reveal | [`0x216de0a7f356bd9c7a1d812a9598e6de88f7b687852361ee731fab4d6ca113f3`](https://testnet.qmsscan.io/tx/0x216de0a7f356bd9c7a1d812a9598e6de88f7b687852361ee731fab4d6ca113f3) | 223784 | 150,080 |
| finalize | [`0x5ad89fa70f64b076fb295f69c90ddf409976c4e79d14d028577bc70479a52283`](https://testnet.qmsscan.io/tx/0x5ad89fa70f64b076fb295f69c90ddf409976c4e79d14d028577bc70479a52283) | 223799 | 43,852 |
| withdraw | [`0x6815ee1f795159adb68d21f6135649e8a66841cea4ba4cc2536d333243d616e1`](https://testnet.qmsscan.io/tx/0x6815ee1f795159adb68d21f6135649e8a66841cea4ba4cc2536d333243d616e1) | 223801 | 30,569 |

## Deploying again

These steps send transactions on QMS testnet, signed with `PRIVATE_KEY` from `.env`. Run everything
from the project root. If a transaction times out, look up its hash on the explorer before retrying:
it may still have been mined.

### 1. Deploy

```
npm run v2:deploy
```

Saves the address, ABI and deploy block to `deployments/qms-testnet-v2.json`. If that file already has
an address, the script stops before sending anything. To deploy a second contract anyway and replace
the file, including its job records, keep a copy of it and pass `--force` after a separate `--`:

```
npm run v2:deploy -- --force
```

### 2. Demo

```
npm run v2:demo
```

Starts a new job, then posts, commits, reveals, finalizes and withdraws. It prints each tx hash and
saves them to the same file. It takes a little over 6 minutes. If it stops halfway, continue the job
before its reveal window closes, or the bond is lost:

```
npm run v2:demo -- <jobId>
```

The salt and bits are saved in `.secrets/` (git-ignored) before the commit is sent. Keep that folder
until the job is revealed.

### 3. Verify on Blockscout

V2 (replace the address after a new deployment):

```
forge verify-contract --root v2 --chain 19480 --rpc-url https://rpc.testnet.qms.finance --verifier blockscout --verifier-url https://testnet.qmsscan.io/api/ --compiler-version 0.8.30 --num-of-optimizations 200 --watch 0xbbe0786558743304beee161a3936e9856b82ff52 src/UsefulWorkBoardV2.sol:UsefulWorkBoardV2
```

v1:

```
forge verify-contract --chain 19480 --rpc-url https://rpc.testnet.qms.finance --verifier blockscout --verifier-url https://testnet.qmsscan.io/api/ --compiler-version 0.8.30 --num-of-optimizations 10000 --watch 0x90de35e40abdb111bf7ab277c6f85cd0fedc4de8 src/UsefulWorkBoard.sol:UsefulWorkBoard
```
