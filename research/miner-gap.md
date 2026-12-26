# Miner solutions compared with 30 s of tabu search

20 blocks of QMS testnet, evenly spread from block 1000 to 223943 (latest block 224043 minus 100),
measured on 2026-12-26. Each block's QUBO has 1024 variables, and lower energy is better.

- **Improving flips**: single-bit flips, out of 1024, that lower the energy of the miner's solution.
- **Our energy**: the best energy after 30 s of tabu search on one CPU thread, started from the miner's
  solution (seed 1, 4 searches in parallel on one computer). It is not proven to be optimal.
- **Improvement**: (miner energy - our energy) / |miner energy|.

Every miner energy was recomputed from the matrix and equals the published `objective_value`.

| Block | Miner energy | Improving flips | Our energy | Improvement |
|---:|---:|---:|---:|---:|
| 1000 | -41864634270304085118 | 62 | -48153044764323298718 | 15.0208% |
| 12734 | -48043291547786620229 | 55 | -52069037382367826154 | 8.3794% |
| 24468 | -44783944121429366735 | 59 | -49761886881261986340 | 11.1155% |
| 36202 | -46614861703274303955 | 47 | -50856412968570675987 | 9.0991% |
| 47935 | -43341966208276838240 | 61 | -49376910742047710599 | 13.9240% |
| 59669 | -45635106979089664167 | 61 | -51189286555067614424 | 12.1708% |
| 71403 | -44384366693907587074 | 53 | -49551924444519328256 | 11.6427% |
| 83137 | -44310386870835410952 | 54 | -49688578868253904043 | 12.1375% |
| 94871 | -45525422153650691946 | 61 | -50803878345106803987 | 11.5945% |
| 106605 | -46622769839624580635 | 56 | -51350046792024840945 | 10.1394% |
| 118338 | -46034830758162957841 | 75 | -50887257618257962777 | 10.5408% |
| 130072 | -46750959941950592907 | 66 | -51895603069834843415 | 11.0044% |
| 141806 | -45676263161889550292 | 65 | -51547378694104628618 | 12.8538% |
| 153540 | -42836878837515115854 | 78 | -48297050942757972482 | 12.7464% |
| 165274 | -46876360445379570652 | 69 | -52031390350308313292 | 10.9971% |
| 177008 | -45535725255313505075 | 75 | -51975220388888445087 | 14.1416% |
| 188741 | -46350131639551787186 | 74 | -51143906484987503175 | 10.3425% |
| 200475 | -44749585723070567257 | 73 | -50219665451962938920 | 12.2238% |
| 212209 | -45278657684891491347 | 64 | -50533554493851912490 | 11.6057% |
| 223943 | -46087629175995698826 | 51 | -50833150905093288530 | 10.2967% |

| | Median | Min | Max |
|---|---:|---:|---:|
| Improving flips | 61.5 | 47 | 78 |
| Improvement | 11.6001% | 8.3794% | 15.0208% |

Search moves per block: 3125331 to 7199329. The solutions found are in
[miner-gap.json](miner-gap.json). Repeat with `npm run qubo:measure`; results may vary, because the
search is limited by time.
