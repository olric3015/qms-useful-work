# qms-useful-work

A small "useful work" job board for QMS testnet (chain id 19480). A client posts a QUBO and locks a
test-QMS reward. Solvers submit bit vectors, the contract scores them on chain, and the lowest energy
is paid after the deadline. Testnet only, not audited.

**Website: https://qms-useful-work.vercel.app**

| Version | Contract (source verified) |
|---|---|
| V2 | [`0xbbe0786558743304beee161a3936e9856b82ff52`](https://testnet.qmsscan.io/address/0xbbe0786558743304beee161a3936e9856b82ff52) |
| BestKnownBoard | [`0xe14bad0c735ca56783877563dd2a4d90e4a5fdcc`](https://testnet.qmsscan.io/address/0xe14bad0c735ca56783877563dd2a4d90e4a5fdcc) |
| v1 | [`0x90de35e40abdb111bf7ab277c6f85cd0fedc4de8`](https://testnet.qmsscan.io/address/0x90de35e40abdb111bf7ab277c6f85cd0fedc4de8) |

## v1 commands

Requires Node 22.18+ and Foundry.

```
npm install
npm test          # type check, helper tests, contract tests
npm run gas       # gas table, measured on a local anvil node
npm run deploy    # deploy, post a 4-city job, submit the solution
npm run settle    # pay out that job after its 10-minute deadline
```

`deploy` and `settle` read `PRIVATE_KEY` from `.env`. Use a throwaway testnet key.
Set `RPC_URL` to rehearse against a local node started with `anvil --chain-id 19480`.

## v1 design notes

- `q` is stored as the bytecode of a data contract, not in storage slots. This makes n = 36 affordable.
- Each `q` value must fit int128, so an energy can never overflow.
- Submissions are accepted up to and including the deadline second. `settle` works from the next second.
- `scripts/qubo.ts` solves exactly up to n = 25 and uses simulated annealing for n = 36.

## v1 known limits

- Submissions are public, so someone can copy a pending solution and get it mined first. Real rewards
  would need commit-reveal.
- If the winner is a contract that rejects payment, `settle` reverts and that reward stays locked.

## V2

`v2/` is a separate Foundry project with `UsefulWorkBoardV2`: up to 172 variables, packed int32
coefficients, commit-reveal with a bond, and pull payments. Helper and scripts are in `scripts/v2/`.

```
npm run v2:test    # helper, contract and local end-to-end tests
npm run v2:gas     # gas table
npm run v2:max-n   # re-measure MAX_N
```

### Gas

Whole-transaction gas from `npm run v2:gas`, on a local node with QMS's limits. Deployment costs
1,330,729 gas.

| n | postJob | commit | reveal, TSP tour | reveal, all bits 1 | finalize | withdraw |
|---:|---:|---:|---:|---:|---:|---:|
| 36 (6 cities) | 754,528 | 79,216 | 150,080 | 230,528 | 43,864 | 30,569 |
| 64 (8 cities) | 1,924,509 | 79,216 | 155,513 | 375,649 | 43,864 | 30,569 |
| 100 (10 cities) | 4,376,594 | 79,216 | 161,938 | 658,315 | 43,864 | 30,569 |
| 128 (11 cities, padded) | 7,068,939 | 79,216 | 170,834 | 957,850 | 43,864 | 30,569 |
| 172 (13 cities, padded) | 12,576,771 | 79,216 | 183,156 | 1,557,799 | 43,864 | 30,569 |

`MAX_N` is 172: the largest n whose worst-case `postJob` (13,306,563 gas) stays within 80% of the
16,777,216 gas transaction cap.

### Demo on testnet

One 6-city TSP job ran from start to finish. Gas and blocks are in [DEPLOY-V2.md](DEPLOY-V2.md),
together with the deploy steps.

- [postJob](https://testnet.qmsscan.io/tx/0x59dbfa1b54b43dad758d403e0a1c5cf8bd4505c59d46b918765be9d73c9237b9)
- [commit](https://testnet.qmsscan.io/tx/0x065a01c9960173df559b54a88fa2e7deb3aff9726ffa4c95bcecab0252a26652)
- [reveal](https://testnet.qmsscan.io/tx/0x216de0a7f356bd9c7a1d812a9598e6de88f7b687852361ee731fab4d6ca113f3)
- [finalize](https://testnet.qmsscan.io/tx/0x5ad89fa70f64b076fb295f69c90ddf409976c4e79d14d028577bc70479a52283)
- [withdraw](https://testnet.qmsscan.io/tx/0x6815ee1f795159adb68d21f6135649e8a66841cea4ba4cc2536d333243d616e1)

### V2 known limits

- Testnet only. The contract has not been audited, so do not use it with real value.
- At most 172 variables, and each coefficient must fit int32.
- A solver who does not reveal in time loses the bond, even if the cause was a lost salt or an outage.
- The lowest revealed energy wins. The contract does not check that it is optimal or a valid tour.
- There is no admin function: a posted job cannot be cancelled or changed.

## Block QUBOs and best known solutions

Every QMS block comes with a 1024-variable QUBO and its miner's solution. These tools recompute the
energies exactly and search for better solutions. They only read, and cache downloads in `.qubo-cache/`.

```
npm run qubo -- verify <block> [bitsFile]                          # recompute the energy
npm run qubo -- gap <block>                                        # single flips that improve the miner's solution
npm run qubo -- solve <block> --seconds S [--from-miner] [--seed N]  # tabu search, saves to solutions/
npm run qubo -- leaderboard 0xe14bad0c735ca56783877563dd2a4d90e4a5fdcc
npm run qubo:test        # includes three real blocks
npm run qubo:measure     # repeat the measurement below
npm run bestknown:test   # contract tests
```

In 20 blocks, 30 s of tabu search from the miner's solution lowered the energy by a median of 11.60%
(8.38% to 15.02%). See [research/miner-gap.md](research/miner-gap.md).

`BestKnownBoard` (in `bestknown/`) is a public log of solutions. It checks no energies and stores
nothing, so readers must verify every claim. [shared/leaderboard.ts](shared/leaderboard.ts) does that: it
ranks solutions by their real energy and accepts a claim only if its claimed energy is exactly right.
The code in `shared/` uses no Node-only APIs. Addresses and hashes are in
[deployments/qms-testnet-bestknown.json](deployments/qms-testnet-bestknown.json).

Known limits (testnet only, not audited):

- The leaderboard scores at most the first 2000 distinct solutions per block. Someone who submits 2000
  worthless ones first can keep later solutions out.
- Submissions are public, so a pending one can be copied and mined first. The earliest one gets the credit.

## Website

`site/` is a static site (Vite, TypeScript, Preact) that uses the code in `shared/`. Transactions are signed
in the visitor's browser wallet. The explorer's block QUBO endpoints do not allow cross-origin requests, so
`/qubo/:block` and `/qubo/:block/instance` are rewritten to them, in `site/vercel.json` and by the dev server.

```
cd site
npm install
npm run dev
npm run build
npm test                 # ABI, backup file and input checks
npm run check -- <url>   # drives a running site in Chrome; sends no transactions
npm run snapshot         # re-verify all BestKnownBoard claims and store the results for the site
npm run deploy           # needs `npx vercel login` and `npx vercel link` once
```

The best known page shows the results stored by `npm run snapshot` while a block's claims are unchanged.
Visitors can repeat every check in their browser.
