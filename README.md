# Rubik's Cube solver (two-phase, symmetry-reduced pruning)

An entry for make.fun's [Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) bounty.

`main.ts` reads each `/input/<id>/cube.txt` (a 54-letter facelet string, faces U R F D L B) and writes a
half-turn-metric move string to `/output/<id>/solution.txt`.

How it works:

- The cube geometry (facelets, face turns, whole-cube rotations and mirrors) is derived from 3D coordinates.
- A Kociemba-style two-phase search, run on six versions of each cube (three axis orientations, each also inverted).
- Phase 1 is pruned by a table over 64430 flip-slice symmetry classes x 2187 twists, built at start-up (exact up
  to distance 8), looked up along all three axes, so the other two axes bound the total length as well. A 2-bit
  copy of it (a quarter of the size) answers most lookups from cache.
- A corner table (2768 corner-permutation symmetry classes x 2187 twists, exact) bounds the total length too.
- A lookup is skipped whenever the parent's distance shows that no child can be pruned by it.
- One search per cube, its length bound tightening with every solution found; a cube solved in 14 moves (always
  full marks) stops early and leaves its nodes to the cubes after it.
- The search stops on a fixed node budget, never on the clock, so two runs write the same bytes.

Run locally on the kit's practice set:

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`node main.ts --selftest` checks the pruning table's consistency.

MIT licensed.
