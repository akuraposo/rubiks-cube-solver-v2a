# Rubik's Cube Solver — two-phase, deeper phase 1

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/akuraposo/rubiks-cube-solver-v2a/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/akuraposo/rubiks-cube-solver-v2a/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A from-scratch two-phase (Kociemba) Rubik's Cube solver for the make.fun bounty
**"Build the best Rubik's Cube solver"**. One program (`main.ts`, Node 22,
stdlib only) answers all 10 cubes of a set in a single run, well inside the
60-second wall budget, deterministically: the search is cut off only by a
fixed node budget, never by the wall clock, so two runs write byte-identical
solutions.

## Approach A: deeper phase 1 + bigger combined pruning tables

- **Phase 1** reaches the subgroup H (all corners and edges oriented, the four
  middle-slice edges in the middle layer). It runs as iterative deepening over
  the phase-1 depth, up to `maxD1 = 18`, so shallow solutions are found first
  and deeper levels are explored only while budget remains.
- **Pruning** uses three combined tables, all built once at startup by BFS:
  twist+flip (2187 × 2048), twist+slice (2187 × 495) and flip+slice
  (2048 × 495). The heuristic is the max of the three, which captures how
  fixing the orientation disturbs the slice and vice versa — strictly stronger
  than the usual max of separate twist/flip/slice tables.
- **Phase 2** solves inside H with the 10 moves {U, D}×{, 2, '} + {R2, L2, F2,
  B2}, pruned by two combined tables (slice+corner and slice+edge, each
  24 × 40320) and run as iterative deepening, so the suffix found for each
  subgroup state is its shortest.
- **Two axes.** The same search runs twice per cube: once on the cube as-is
  (U/D phase-1 axis) and once on a face-relabeled copy (F/B axis), each with
  half the node budget; the shorter verified solution wins. Relabeling (not
  a rotation — a rotation moves the centres out of the reachable orbit) maps
  the cube group to itself, so the relabeled cube is a genuine cube and its
  solution maps back through the inverse face cycle.
- A compression pass merges adjacent same-face moves across the phase
  boundary and is verified by replaying the moves on the cube.

## Local results

Graded locally with the kit (`grade-local`) on the practice set; the
harness in `bench/` also scores extra sets drawn with the kit's own
generator. Scores are out of 1,000,000 (house baseline two-phase 1.0.0:
564,967; v1 entry: 670,078).

| set | score | avg moves |
| --- | --- | --- |
| practice (kit) | 719,562 | 18.50 |
| s1 (generated) | 741,204 | 18.30 |
| s2 (generated) | 719,115 | 19.00 |
| s3 (generated) | 714,398 | 19.10 |

One run takes ~23 s of CPU time (two axes, 45M search nodes per cube),
well inside the 60-second wall budget; two runs write byte-identical
solutions (deterministic).

## Files

- `main.ts` — the whole solver (entrypoint, run as `node /bot/main.ts`).
- `bench/` — local benchmark harness (kit scorer + set generator; not part
  of the graded entry's runtime, kept here for transparency).
- `sets/` — extra practice sets drawn with the kit's generator.
- `LICENSE` — MIT.
- `.makefun/owner.json` — claim file naming the payout wallet.
