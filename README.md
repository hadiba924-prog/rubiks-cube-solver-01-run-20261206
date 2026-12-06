# Rubik's Cube Solver — make.fun bounty entry

Entry for **"Build the best Rubik's Cube solver, 6 December 2026"**
(`rubiks-cube-solver-01-run-20261206`, $150). Original work, implemented
from scratch — no baseline, starter, or generator code was read or copied.

## How it works

A Kociemba two-phase solver, written in erasable TypeScript (`main.ts`,
Node 22, standard library only, no network, no install):

- **Cubie model** — corner/edge permutation + orientation, with the six
  clockwise face-turn tables; facelet conversion in standard Kociemba
  order (faces U, R, F, D, L, B).
- **Coordinates** — twist (2187), flip (2048), slice (495), corner
  permutation (40320), UD-edge permutation (40320), slice permutation (24).
- **Pruning tables, all BFS-generated at startup (~1.5 s)** — combined
  twist+flip, flip+slice, twist+slice, slice-only, and combined
  phase-2 tables (corner-perm × slice-perm, edge-perm × slice-perm).
  Phase 1 uses `max(tfP, fsP, tsP)`; phase 2 uses
  `max(cpSpP, epSpP)`.
- **Search** — phase-1 IDA* into the G1 subgroup (depth ≤ 13),
  enumerating up to 5000 solutions per depth limit, each completed by a
  phase-2 IDA*; best total kept. Successors are tried best-first in
  both phases. Budgets are deterministic **node counts**, never wall
  time, so two runs are byte-identical.
- **Symmetry** — the cube is also solved in 6 orientations, one per
  U-axis, via conjugation (`C* = ρ⁻¹·C·ρ`, which preserves optimal
  length — plain string relabelling does not), with moves mapped back
  through the rotation's face map and verified against the original
  cube. A global-best bound prunes later orientations to solutions
  strictly better than the incumbent.

## Results (official `grade-local`, process driver)

| Metric | Value |
|---|---|
| Practice score | **656,308 / 1,000,000** |
| Solved | 10/10 |
| Average moves | 19.9 (par 14–16) |
| Wall time | 19.8 s / 19.4 s of the 60 s budget (33%) |
| Determinism | Two executions reproduced byte for byte |
| Repo size | 36,886 bytes total (main.ts 32,945 + LICENSE + README) |
| House baseline | ~608,000 — beaten |

Per-instance moves: i001=21, i002=20, i003=20, i004=20, i005=19,
i006=19, i007=21, i008=19, i009=20, i010=20.

## Tuning notes (measured on the practice set, one change at a time)

- Combined twist+flip table: phase-1 nodes at depth 10 fell 33M → 461k.
- Combined phase-2 tables (corner/edge-perm × slice-perm) fixed the
  cubes whose phase-1 prefixes kept exhausting their phase-2 cap.
- Best-first successor order in both IDA* searches: same score, ~30%
  less wall time.
- 6-orientation symmetry (conjugation): 641,176 → 652,124.
- Node budget 20M → 30M per cube: +4,184 points but wall 19 s → 26 s
  (44% of the 60 s budget — the grader warns the final set is a new
  draw and the server sandbox can be slower). Reverted to 20M.
- Global-best pruning across orientations recovered the 30M score
  (656,308) at the 20M budget, wall back to ~19.5 s.
- Raising the per-limit solution cap 5000 → 20000 hurt (budget burned
  enumerating at low limits, depth 13 reached less often) — reverted.
- Phase-1 depth 14 never changed the score — reverted to 13.

## Running it

```sh
node main.ts   # reads $MAKEFUN_INPUT_DIR/<id>/cube.txt (default /input)
               # writes $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (default /output)
```

Or grade it with the kit:

```sh
node cli/makefun.mjs grade-local --kit <kitdir> --bot <entrydir> --driver process
```

## Files

- `main.ts` — the whole solver + runner (single file, stdlib only)
- `LICENSE` — MIT
- `README.md` — this file
