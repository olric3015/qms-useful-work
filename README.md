# QMS Useful Work

An open test bed for useful work on QMS: post an optimization problem with a reward, anyone can solve it, the contract checks the answer and pays. Hard to solve, cheap to verify.

## Why QMS

QMS miners solve QUBO optimization problems to produce blocks (Proof of Useful Work), and QMS plans a
marketplace where clients submit real problems. This project lets anyone try that idea on Testnet 2 today.

Delivery routes are one example. In a [post on December 25, 2026](https://x.com/QMSNetwork/status/2136446644426362901),
QMS wrote: "Finding the most efficient delivery route is one example of the real-world problems QMS miners
could help solve through Proof of Useful Work in the future."

[Job 1](https://qms-useful-work.vercel.app/#/jobs/1) on our job board is a 13-city delivery route (TSP) problem
that anyone can try today on Testnet 2 (open for new answers until December 29, 2026, 09:28 UTC).

## What it does

A QUBO is a puzzle where you pick a set of yes/no choices. Every combination of choices has a score, and
lower is better. Trying all combinations quickly becomes impossible, but scoring one answer is easy.

**Job board (V2).** A client posts a QUBO and locks a reward in test QMS. Solvers first commit to a hidden
answer with a small bond, then reveal it, so nobody can copy an answer before it is locked in. The contract
scores every revealed answer itself, and the lowest score wins the reward.

**Best known board.** Every QMS block comes with a 1024-variable QUBO and its miner's solution. Anyone can
search for a better solution and publish it. These problems are too large to score in the contract, so it
only records claims, and the website recomputes each score exactly from the block's data.

## What we measured

We took 20 QMS testnet blocks and ran 30 seconds of tabu search (a standard search method) on each, starting
from the miner's solution.

| Energy compared with the miner's solution | |
|---|---:|
| Median | 11.6% lower |
| Smallest improvement | 8.4% lower |
| Largest improvement | 15.0% lower |
| Blocks improved | 20 of 20 |

"Energy" is the score of a solution. The solutions we found are not proven to be optimal, and we make no
claims about why the gap exists. See the [method and full table](research/miner-gap.md) and the
[raw data](research/miner-gap.json).

## Try it

1. Open the live site: **https://qms-useful-work.vercel.app**. You can browse and solve without a wallet.
2. To post a job or submit a solution, connect a browser wallet and get test QMS from the
   [faucet](https://faucet.testnet.qms.finance).
3. Follow any transaction on the [explorer](https://testnet.qmsscan.io).

MetaMask may show a warning for this new domain. It has been reported to MetaMask as a false positive. The
site only calls the verified contracts below and never asks for token approvals.

One job has already run from start to finish on testnet:
[post](https://testnet.qmsscan.io/tx/0x59dbfa1b54b43dad758d403e0a1c5cf8bd4505c59d46b918765be9d73c9237b9),
[commit](https://testnet.qmsscan.io/tx/0x065a01c9960173df559b54a88fa2e7deb3aff9726ffa4c95bcecab0252a26652),
[reveal](https://testnet.qmsscan.io/tx/0x216de0a7f356bd9c7a1d812a9598e6de88f7b687852361ee731fab4d6ca113f3),
[finalize](https://testnet.qmsscan.io/tx/0x5ad89fa70f64b076fb295f69c90ddf409976c4e79d14d028577bc70479a52283),
[withdraw](https://testnet.qmsscan.io/tx/0x6815ee1f795159adb68d21f6135649e8a66841cea4ba4cc2536d333243d616e1).

## Architecture

```mermaid
flowchart LR
  subgraph browser["Visitor's browser"]
    site["Website"]
    solver["Solver<br/>(Web Worker)"]
    wallet["Wallet"]
  end
  rpc["QMS testnet RPC"]
  api["Blockscout API<br/>(testnet.qmsscan.io)"]
  contracts["Contracts<br/>V2 job board, BestKnownBoard"]
  vercel["Vercel rewrite<br/>/qubo/:block"]
  qubo["qmsscan QUBO endpoints"]

  site <-->|"problem, solution"| solver
  site -->|"asks to sign"| wallet
  wallet -->|"transactions"| rpc
  site -->|"contract reads"| rpc
  site -->|"event logs"| api
  rpc --> contracts
  api --> contracts
  site -->|"block QUBOs"| vercel
  vercel --> qubo
```

There is no backend of our own. The site is a set of static files, and the solver runs on the visitor's
computer. The rewrite is needed because the explorer's QUBO endpoints do not accept requests from other sites.

## Contracts

All three are on QMS testnet (chain id 19480), with verified source code.

| Contract | Purpose | Address |
|---|---|---|
| UsefulWorkBoardV2 | Job board with rewards, commit-reveal and bonds | [`0xbbe0786558743304beee161a3936e9856b82ff52`](https://testnet.qmsscan.io/address/0xbbe0786558743304beee161a3936e9856b82ff52) |
| BestKnownBoard | Public log of solutions to block QUBOs | [`0xe14bad0c735ca56783877563dd2a4d90e4a5fdcc`](https://testnet.qmsscan.io/address/0xe14bad0c735ca56783877563dd2a4d90e4a5fdcc) |
| UsefulWorkBoard (v1) | First version, kept for reference | [`0x90de35e40abdb111bf7ab277c6f85cd0fedc4de8`](https://testnet.qmsscan.io/address/0x90de35e40abdb111bf7ab277c6f85cd0fedc4de8) |

## Known limits

- Testnet only. The contracts have not been audited, so do not use them with real value.
- A job can have at most 172 variables, and each coefficient must fit int32.
- A solver who does not reveal in time loses the bond.
- The job board pays the lowest score revealed. It does not check that the answer is optimal.
- The best known board scores at most the first 2000 distinct claims per block. Someone could fill a block
  with worthless claims and keep later ones out.
- MetaMask may flag the site's domain, as described above.

## Roadmap

The plan for January to March 2027 is in [ROADMAP.md](ROADMAP.md).

## Run locally

Requires Node 22.18+, and [Foundry](https://getfoundry.sh) for the contract tests.

```
git clone https://github.com/olric3015/qms-useful-work.git
cd qms-useful-work
npm install
npm run v2:test          # job board tests
npm run qubo -- gap 1000 # inspect the QUBO of block 1000

cd site
npm install
npm run dev              # website on http://localhost:5173
```

All commands, gas costs and design notes are in [docs/DETAILS.md](docs/DETAILS.md). Deployment steps are in
[DEPLOY-V2.md](DEPLOY-V2.md).
