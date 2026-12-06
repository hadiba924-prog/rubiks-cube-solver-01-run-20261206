// main.ts — Rubik's Cube solver: Kociemba two-phase, implemented from scratch.
//
// One run answers 10 instances (i001..i010) from <input>/<id>/cube.txt
// (54-letter Kociemba facelet string, faces U,R,F,D,L,B) and writes
// <input>/<id>/solution.txt style answers to <output>/<id>/solution.txt.
// Input/output roots come from MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// (default /input and /output, as the grader mounts them).
//
// Method (from first principles, no copied solver code):
//   * Cubie model (corner/edge permutation + orientation) with the 6
//     clockwise face turns as permutation tables.
//   * Coordinates: twist (3^7), flip (2^11), UD-slice (C(12,4)) for
//     phase 1; corner permutation (8!), UD-edge permutation (8!),
//     slice permutation (4!) for phase 2.
//   * Pruning tables for every coordinate, built at startup by BFS.
//   * Phase 1: IDA* into the G1 subgroup (edges oriented, corners
//     oriented, slice edges in the slice). Phase 2: IDA* inside G1
//     with the 10 quarter/half turns U,D,R2,L2,F2,B2.
//   * Many phase-1 candidates are tried (minimal depth, then +1, +2)
//     and each gets a phase-2 search capped by a node budget; the
//     shortest total wins. Budgets are node counts, never wall time,
//     so two runs are byte-identical (deterministic).
//   * Node 22 erasable TypeScript only: this file is plain JavaScript
//     (no type syntax at all), stdlib only, no network, no clock.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------- moves
const FACE_LETTERS = 'URFDLB';
const FACE_INDEX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

export function moveName(m) {
  const f = (m / 3) | 0;
  const p = m % 3;
  return FACE_LETTERS[f] + (p === 0 ? '' : p === 1 ? '2' : "'");
}
export function inverseMove(m) {
  const f = (m / 3) | 0;
  const p = m % 3;
  return f * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
}
function moveFace(m) { return (m / 3) | 0; }

// All 18 half-turn-metric moves, index = face*3 + (power-1).
export const ALL_MOVES = [];
for (let i = 0; i < 18; i++) ALL_MOVES.push(i);
// Phase-2 moves (inside G1): U,U2,U',D,D2,D',R2,L2,F2,B2.
export const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ------------------------------------------------------- cubie model
// Corner positions: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edge positions: 0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB,
//                 8 FR, 9 FL, 10 BL, 11 BR.
// A clockwise quarter turn of a face permutes cubies as below
// (new cubie at position i is the one that was at MOVE_*[f][i]).
const MOVE_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const MOVE_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], // U
  [2, 0, 0, 1, 1, 0, 0, 2], // R
  [1, 2, 0, 0, 2, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 1, 2, 0, 0, 2, 1, 0], // L
  [0, 0, 1, 2, 0, 0, 2, 1], // B
];
const MOVE_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L (edges cycle UL->FL->DL->BL->UL)
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const MOVE_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // U
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // R
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // L
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1], // B
];

export function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
export function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
export function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
export function cubeEquals(a, b) {
  for (let i = 0; i < 8; i++) if (a.cp[i] !== b.cp[i] || a.co[i] !== b.co[i]) return false;
  for (let i = 0; i < 12; i++) if (a.ep[i] !== b.ep[i] || a.eo[i] !== b.eo[i]) return false;
  return true;
}
// composeStates(a, b): the state reached by applying a's moves, then b's
// moves (Kociemba's CornerMultiply/EdgeMultiply convention).
export function composeStates(a, b) {
  const ncp = new Array(8);
  const nco = new Array(8);
  const nep = new Array(12);
  const neo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const s = b.cp[i];
    ncp[i] = a.cp[s];
    nco[i] = (a.co[s] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const s = b.ep[i];
    nep[i] = a.ep[s];
    neo[i] = (a.eo[s] + b.eo[i]) % 2;
  }
  return { cp: ncp, co: nco, ep: nep, eo: neo };
}
// invertState(a): the state that undoes a (composeStates(a, invertState(a))
// is the solved cube). Corner orientation flips sign at the swapped spot;
// edge orientation is symmetric and stays as-is.
export function invertState(a) {
  const icp = new Array(8);
  const ico = new Array(8);
  const iep = new Array(12);
  const ieo = new Array(12);
  for (let i = 0; i < 8; i++) {
    icp[a.cp[i]] = i;
    ico[a.cp[i]] = (3 - a.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    iep[a.ep[i]] = i;
    ieo[a.ep[i]] = a.eo[i];
  }
  return { cp: icp, co: ico, ep: iep, eo: ieo };
}

function applyFace(c, f) {
  const ncp = new Array(8);
  const nco = new Array(8);
  const nep = new Array(12);
  const neo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const s = MOVE_CP[f][i];
    ncp[i] = c.cp[s];
    nco[i] = (c.co[s] + MOVE_CO[f][i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const s = MOVE_EP[f][i];
    nep[i] = c.ep[s];
    neo[i] = (c.eo[s] + MOVE_EO[f][i]) % 2;
  }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}
export function applyMove(c, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyFace(c, f);
}
export function applyMoves(c, moves) {
  for (const m of moves) applyMove(c, m);
}

// -------------------------------------------------- facelet conversion
// Kociemba facelet order: faces U,R,F,D,L,B, each 9 facelets row-major.
// CORNER_FACELET[i] lists the 3 facelet indices of corner position i,
// in the order of the cubie's home colours (U/D colour first).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = [
  ['U', 'R', 'F'], ['U', 'F', 'L'], ['U', 'L', 'B'], ['U', 'B', 'R'],
  ['D', 'F', 'R'], ['D', 'L', 'F'], ['D', 'B', 'L'], ['D', 'R', 'B'],
];
const EDGE_COLOR = [
  ['U', 'R'], ['U', 'F'], ['U', 'L'], ['U', 'B'],
  ['D', 'R'], ['D', 'F'], ['D', 'L'], ['D', 'B'],
  ['F', 'R'], ['F', 'L'], ['B', 'L'], ['B', 'R'],
];

export function cubeToFacelet(c) {
  // Centres never move: U=4, R=13, F=22, D=31, L=40, B=49.
  const f = new Array(54);
  f[4] = 'U'; f[13] = 'R'; f[22] = 'F'; f[31] = 'D'; f[40] = 'L'; f[49] = 'B';
  for (let i = 0; i < 8; i++) {
    const j = c.cp[i];
    const ori = c.co[i];
    for (let k = 0; k < 3; k++) {
      f[CORNER_FACELET[i][(k + ori) % 3]] = CORNER_COLOR[j][k];
    }
  }
  for (let i = 0; i < 12; i++) {
    const j = c.ep[i];
    const ori = c.eo[i];
    for (let k = 0; k < 2; k++) {
      f[EDGE_FACELET[i][(k + ori) % 2]] = EDGE_COLOR[j][k];
    }
  }
  return f.join('');
}

function findCorner(colors) {
  const key = colors.slice().sort().join('');
  for (let j = 0; j < 8; j++) {
    if (CORNER_COLOR[j].slice().sort().join('') === key) return j;
  }
  return -1;
}
function findEdge(colors) {
  const key = colors.slice().sort().join('');
  for (let j = 0; j < 12; j++) {
    if (EDGE_COLOR[j].slice().sort().join('') === key) return j;
  }
  return -1;
}

export function faceletToCube(s) {
  if (typeof s !== 'string' || s.length !== 54) {
    throw new Error('cube.txt must be a 54-letter facelet string');
  }
  const f = s.split('');
  for (const ch of f) {
    if (!FACE_INDEX.hasOwnProperty(ch)) throw new Error('bad facelet letter: ' + ch);
  }
  const c = solvedCube();
  for (let i = 0; i < 8; i++) {
    const colors = CORNER_FACELET[i].map((idx) => f[idx]);
    const j = findCorner(colors);
    if (j < 0) throw new Error('invalid corner at position ' + i);
    c.cp[i] = j;
    // Orientation: the U/D colour of the cubie sits at facelet (k + ori) % 3
    // with k = 0, so ori is the slot holding a U or D facelet.
    let ori = -1;
    for (let k = 0; k < 3; k++) {
      if (f[CORNER_FACELET[i][k]] === 'U' || f[CORNER_FACELET[i][k]] === 'D') { ori = k; break; }
    }
    if (ori < 0) throw new Error('invalid corner orientation at position ' + i);
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const colors = EDGE_FACELET[i].map((idx) => f[idx]);
    const j = findEdge(colors);
    if (j < 0) throw new Error('invalid edge at position ' + i);
    c.ep[i] = j;
    // Orientation: the cubie's first colour sits at slot ori.
    c.eo[i] = f[EDGE_FACELET[i][0]] === EDGE_COLOR[j][0] ? 0 : 1;
  }
  return c;
}

// ------------------------------------------------------- cube rotations
// A rotation moves every facelet to another facelet slot. Each facelet
// has a 3D position: pos = n + v*(1-r) + u*(c-1), where n is the face
// normal, v points toward row 0 and u toward increasing column. A
// rotation is an integer axis permutation (a 3x3 matrix with entries
// 0/+1/-1); applying it to (normal, position) gives the target slot.
// The rotation group is generated by 90-degree turns about the x (R)
// and z (U) axes; composing them yields all 24 orientations.
//
// A rotation also maps faces: P(X) is the position the original face X
// moves to. A move of face F' in the rotated frame is a move of face
// invFace[F'] = P^-1(F') in the original frame, with the same power
// (a proper rotation preserves clockwise sense).
const FACE_GEO = [
  { n: [0, 0, 1], v: [0, -1, 0], u: [1, 0, 0] }, // U
  { n: [1, 0, 0], v: [0, 0, 1], u: [0, -1, 0] }, // R
  { n: [0, 1, 0], v: [0, 0, 1], u: [1, 0, 0] }, // F
  { n: [0, 0, -1], v: [0, 1, 0], u: [1, 0, 0] }, // D
  { n: [-1, 0, 0], v: [0, 0, 1], u: [0, 1, 0] }, // L
  { n: [0, -1, 0], v: [0, 0, 1], u: [-1, 0, 0] }, // B
];
const CENTER_IDX = [4, 13, 22, 31, 40, 49];

function faceletGeom(i) {
  const f = (i / 9) | 0;
  const r = (((i % 9) / 3) | 0);
  const c = i % 3;
  const g = FACE_GEO[f];
  const pos = [
    g.n[0] + g.v[0] * (1 - r) + g.u[0] * (c - 1),
    g.n[1] + g.v[1] * (1 - r) + g.u[1] * (c - 1),
    g.n[2] + g.v[2] * (1 - r) + g.u[2] * (c - 1),
  ];
  return { n: g.n, pos };
}
const GEOM_KEY_TO_INDEX = new Map();
for (let i = 0; i < 54; i++) {
  const { n, pos } = faceletGeom(i);
  GEOM_KEY_TO_INDEX.set(n.join(',') + '|' + pos.join(','), i);
}
function applyMat(M, v) {
  return [
    M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
    M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
    M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
  ];
}
// 90-degree right-hand-rule turns about the x (R) and z (U) axes.
const ROT_X90 = [[1, 0, 0], [0, 0, -1], [0, 1, 0]];
const ROT_Z90 = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];

function rotationFromMatrix(M) {
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const { n, pos } = faceletGeom(i);
    const n2 = applyMat(M, n);
    const p2 = applyMat(M, pos);
    const j = GEOM_KEY_TO_INDEX.get(n2.join(',') + '|' + p2.join(','));
    if (j === undefined) throw new Error('rotation maps a facelet off the cube');
    perm[i] = j;
  }
  // Face map P: original face X moves to position P(X).
  const P = [0, 1, 2, 3, 4, 5];
  for (let f = 0; f < 6; f++) P[f] = (perm[CENTER_IDX[f]] / 9) | 0;
  const invFace = [0, 1, 2, 3, 4, 5];
  for (let f = 0; f < 6; f++) invFace[P[f]] = f;
  return { perm, invFace };
}
function matMul(A, B) {
  // Apply B first, then A.
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      C[i][j] = A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j];
    }
  }
  return C;
}

let ROTATIONS = null;
export function allRotations() {
  if (ROTATIONS) return ROTATIONS;
  const mats = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]]];
  const seen = new Set([mats[0].flat().join(',')]);
  const queue = [0];
  while (queue.length > 0) {
    const cur = mats[queue.shift()];
    for (const G of [ROT_X90, ROT_Z90]) {
      const next = matMul(G, cur);
      const key = next.flat().join(',');
      if (!seen.has(key)) {
        seen.add(key);
        queue.push(mats.length);
        mats.push(next);
      }
    }
  }
  ROTATIONS = mats.map((M) => rotationFromMatrix(M));
  return ROTATIONS;
}
export function rotateFaceletString(s, rot) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[rot.perm[i]] = s[i];
  return out.join('');
}
export function inverseRotation(rot) {
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) perm[rot.perm[i]] = i;
  const invFace = [0, 1, 2, 3, 4, 5];
  for (let f = 0; f < 6; f++) invFace[rot.invFace[f]] = f;
  return { perm, invFace };
}
export function composeRotations(a, b) {
  // Apply a first, then b.
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) perm[i] = b.perm[a.perm[i]];
  const invFace = [0, 1, 2, 3, 4, 5];
  for (let f = 0; f < 6; f++) invFace[f] = a.invFace[b.invFace[f]];
  return { perm, invFace };
}

// -------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push(new Array(13).fill(0));
  for (let k = 0; k <= n && k <= 12; k++) {
    BINOM[n][k] = k === 0 || k === n ? 1 : BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
}

// Lehmer code of a permutation of 0..n-1.
function permIndex(arr, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) cnt++;
    idx = idx * (n - i) + cnt;
  }
  return idx;
}
function permFromIndex(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array(n);
  let rem = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rem / f) | 0;
    rem -= q * f;
    out[i] = avail.splice(q, 1)[0];
  }
  return out;
}

// ---------------------------------------------------------- coordinates
export function twistOf(c) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}
export function flipOf(c) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}
// Combination index of the 4 UD-slice edges (ep 8..11) among the 12 slots.
// The raw combination rank of the solved cube (edges home at slots
// 8,9,10,11) is 494, so the coordinate is 494 - rank: 0 means solved,
// which the phase-1 search requires.
export function sliceOf(c) {
  let idx = 0;
  let k = 0;
  for (let i = 0; i < 12; i++) {
    if (c.ep[i] >= 8) { idx += BINOM[i][k + 1]; k++; }
  }
  return 494 - idx;
}
export function cpIndexOf(c) { return permIndex(c.cp, 8); }
export function epUDIndexOf(c) {
  const arr = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] < 8) arr.push(c.ep[i]);
  return permIndex(arr, 8);
}
export function slicePermOf(c) {
  const arr = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) arr.push(c.ep[i] - 8);
  return permIndex(arr, 4);
}

export function cubeFromTwist(t) {
  const c = solvedCube();
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = t % 3;
    sum += c.co[i];
    t = (t / 3) | 0;
  }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}
export function cubeFromFlip(f) {
  const c = solvedCube();
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = f % 2;
    sum += c.eo[i];
    f = (f / 2) | 0;
  }
  c.eo[11] = sum % 2;
  return c;
}
export function cubeFromSlice(s) {
  const c = solvedCube();
  const pos = [];
  let rem = 494 - s; // sliceOf is 494 - raw rank, so unrank the raw rank
  for (let k = 3; k >= 0; k--) {
    let n = k;
    while (n + 1 <= 11 && BINOM[n + 1][k + 1] <= rem) n++;
    pos.push(n);
    rem -= BINOM[n][k + 1];
  }
  pos.sort((a, b) => a - b);
  const used = new Array(12).fill(false);
  for (let k = 0; k < 4; k++) { c.ep[pos[k]] = 8 + k; used[pos[k]] = true; }
  let e = 0;
  for (let i = 0; i < 12; i++) if (!used[i]) c.ep[i] = e++;
  return c;
}
export function cubeFromCP(idx) {
  const c = solvedCube();
  c.cp = permFromIndex(idx, 8);
  return c;
}
export function cubeFromEPUD(idx) {
  const c = solvedCube();
  const p = permFromIndex(idx, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  for (let i = 8; i < 12; i++) c.ep[i] = i;
  return c;
}
export function cubeFromSlicePerm(idx) {
  const c = solvedCube();
  const p = permFromIndex(idx, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  return c;
}

// ------------------------------------------------- move + pruning tables
// A move table maps (coordinate, move) -> new coordinate. Built by
// applying the move to a representative cubie cube and re-reading the
// coordinate, so the tables are derived from the cubie model above.
function buildMoveTable(n, setFn, getFn, moves) {
  const tab = new Uint16Array(n * moves.length);
  for (let v = 0; v < n; v++) {
    const base = setFn(v);
    for (let mi = 0; mi < moves.length; mi++) {
      const d = cloneCube(base);
      applyMove(d, moves[mi]);
      tab[v * moves.length + mi] = getFn(d);
    }
  }
  return tab;
}
function buildPrune(n, moveTable, numMoves) {
  const depth = new Int8Array(n);
  depth.fill(-1);
  depth[0] = 0;
  let frontier = [0];
  let d = 0;
  while (frontier.length > 0) {
    d++;
    const next = [];
    for (const v of frontier) {
      const base = v * numMoves;
      for (let m = 0; m < numMoves; m++) {
        const w = moveTable[base + m];
        if (depth[w] < 0) { depth[w] = d; next.push(w); }
      }
    }
    frontier = next;
  }
  return depth;
}

// Combined twist+flip pruning table (2187 x 2048 states). The separate
// twist (max depth 6) and flip (max depth 8) tables are far too weak on
// their own: with max(twist, flip, slice) the phase-1 IDA* needs ~33M
// nodes to reach depth 10 on the practice set. The combined table's
// distance dominates both components, so it prunes the search by orders
// of magnitude. Built once by BFS over (twist, flip) pairs, stepping both
// coordinates with their move tables.
function buildTwistFlipPrune(twistM, flipM) {
  const N = 2187 * 2048;
  const depth = new Uint8Array(N);
  depth.fill(255);
  const queue = new Int32Array(N);
  let head = 0;
  let tail = 0;
  depth[0] = 0;
  queue[tail++] = 0;
  let d = 0;
  while (head < tail) {
    const layerEnd = tail;
    d++;
    while (head < layerEnd) {
      const idx = queue[head++];
      const tw = (idx / 2048) | 0;
      const fl = idx - tw * 2048;
      const twBase = tw * 18;
      const flBase = fl * 18;
      for (let m = 0; m < 18; m++) {
        const nidx = twistM[twBase + m] * 2048 + flipM[flBase + m];
        if (depth[nidx] === 255) {
          depth[nidx] = d;
          queue[tail++] = nidx;
        }
      }
    }
  }
  return depth;
}

// Combined two-coordinate pruning table: BFS over (a, b) pairs, stepping
// both coordinates with their move tables. Used for phase 2 as
// (cornerPerm, slicePerm) and (edgePerm, slicePerm): each combined
// distance dominates its components, which is what phase 2 needs — with
// only max(cp, ep, sp) every phase-2 attempt for i010 burned its whole
// 100k-node cap without finding a solution.
function buildCombinedPrune(n1, n2, moveTable1, moveTable2, numMoves) {
  const N = n1 * n2;
  const depth = new Uint8Array(N);
  depth.fill(255);
  const queue = new Int32Array(N);
  let head = 0;
  let tail = 0;
  depth[0] = 0;
  queue[tail++] = 0;
  let d = 0;
  while (head < tail) {
    const layerEnd = tail;
    d++;
    while (head < layerEnd) {
      const idx = queue[head++];
      const a = (idx / n2) | 0;
      const b = idx - a * n2;
      const aBase = a * numMoves;
      const bBase = b * numMoves;
      for (let m = 0; m < numMoves; m++) {
        const nidx = moveTable1[aBase + m] * n2 + moveTable2[bBase + m];
        if (depth[nidx] === 255) {
          depth[nidx] = d;
          queue[tail++] = nidx;
        }
      }
    }
  }
  return depth;
}

let TABLES = null;
export function buildTables() {
  if (TABLES) return TABLES;
  const twistM = buildMoveTable(2187, cubeFromTwist, twistOf, ALL_MOVES);
  const flipM = buildMoveTable(2048, cubeFromFlip, flipOf, ALL_MOVES);
  const sliceM = buildMoveTable(495, cubeFromSlice, sliceOf, ALL_MOVES);
  const cpM = buildMoveTable(40320, cubeFromCP, cpIndexOf, P2_MOVES);
  const epM = buildMoveTable(40320, cubeFromEPUD, epUDIndexOf, P2_MOVES);
  const spM = buildMoveTable(24, cubeFromSlicePerm, slicePermOf, P2_MOVES);
  TABLES = {
    twistM, flipM, sliceM, cpM, epM, spM,
    tfP: buildTwistFlipPrune(twistM, flipM),
    sliceP: buildPrune(495, sliceM, 18),
    // Pairwise phase-1 tables: each combined distance dominates its
    // components, so max(tfP, fsP, tsP) prunes the phase-1 tree much
    // harder than max(tfP, sliceP) — traversal, not phase 2, eats ~97%
    // of the node budget.
    fsP: buildCombinedPrune(2048, 495, flipM, sliceM, 18),
    tsP: buildCombinedPrune(2187, 495, twistM, sliceM, 18),
    cpSpP: buildCombinedPrune(40320, 24, cpM, spM, 10),
    epSpP: buildCombinedPrune(40320, 24, epM, spM, 10),
  };
  return TABLES;
}

// ---------------------------------------------------------------- search
// Deterministic node budgets (never wall time): the whole run is a pure
// function of the inputs, so two executions are byte-identical.
const TOTAL_NODE_BUDGET_PER_CUBE = 20000000;
const P2_NODE_CAP_PER_CALL = 300000;
const MAX_SOLUTIONS_PER_P1_LIMIT = 5000;
const MAX_P1_DEPTH = 13;

function solveCubeInternal(cube, T, totalBudget, log, globalBest) {
  if (globalBest === undefined) globalBest = Infinity;
  const tw0 = twistOf(cube);
  const fl0 = flipOf(cube);
  const sl0 = sliceOf(cube);
  const state = {
    nodes: 0, aborted: false, overCap: false, nodeCap: totalBudget,
    best: null, bestLen: Infinity,
    solsThisLimit: 0, stopEnum: false,
    p2Calls: 0, p2CapHits: 0, p2Exhausted: 0, p2Found: 0,
    p2FoundNodes: 0, p2ExhaustedNodes: 0,
  };

  // Per-depth scratch (grows on demand): successor coordinates, their
  // heuristic, and the best-first move order. No allocation happens in
  // the hot search loops.
  const scratch1 = [];
  const scratch2 = [];
  function scr1(d) {
    while (scratch1.length <= d) {
      scratch1.push({
        tw: new Int32Array(18), fl: new Int32Array(18), sl: new Int32Array(18),
        h: new Int8Array(18), ord: new Int8Array(18),
      });
    }
    return scratch1[d];
  }
  function scr2(d) {
    while (scratch2.length <= d) {
      scratch2.push({
        cp: new Int32Array(10), ep: new Int32Array(10), sp: new Int32Array(10),
        h: new Int8Array(10), ord: new Int8Array(10),
      });
    }
    return scratch2[d];
  }

  // Phase-2 IDA* inside G1. Returns phase-2 move ordinals (0..9) or null.
  // Successors are tried best-first (lowest resulting heuristic first):
  // IDA* still proves the minimal depth, but finds it with far fewer
  // nodes, and the heuristic is passed down so it is computed once.
  function dfs2(cp, ep, sp, depth, limit, prevFace, path, h) {
    if (state.aborted || state.overCap) return null;
    state.nodes++;
    if (state.nodes > state.nodeCap) {
      state.overCap = true;
      if (state.nodeCap >= totalBudget) state.aborted = true;
      return null;
    }
    if (depth + h > limit) return null;
    if (depth === limit) return (cp === 0 && ep === 0 && sp === 0) ? path.slice() : null;
    const s = scr2(depth);
    for (let o = 0; o < 10; o++) {
      const cp1 = T.cpM[cp * 10 + o];
      const ep1 = T.epM[ep * 10 + o];
      const sp1 = T.spM[sp * 10 + o];
      s.cp[o] = cp1; s.ep[o] = ep1; s.sp[o] = sp1;
      s.h[o] = Math.max(T.cpSpP[cp1 * 24 + sp1], T.epSpP[ep1 * 24 + sp1]);
      s.ord[o] = o;
    }
    for (let i = 1; i < 10; i++) {
      const o = s.ord[i];
      const hv = s.h[o];
      let j = i - 1;
      while (j >= 0 && s.h[s.ord[j]] > hv) { s.ord[j + 1] = s.ord[j]; j--; }
      s.ord[j + 1] = o;
    }
    for (let k = 0; k < 10; k++) {
      const o = s.ord[k];
      const mv = P2_MOVES[o];
      if (moveFace(mv) === prevFace) continue;
      path.push(o);
      const r = dfs2(s.cp[o], s.ep[o], s.sp[o], depth + 1, limit, moveFace(mv), path, s.h[o]);
      path.pop();
      if (r) return r;
      if (state.aborted || state.overCap) return null;
    }
    return null;
  }

  function phase2(cp0, ep0, sp0, lastFace, maxDepth, callCap) {
    const callStart = state.nodes;
    const h = Math.max(T.cpSpP[cp0 * 24 + sp0], T.epSpP[ep0 * 24 + sp0]);
    if (h > maxDepth) return null;
    state.p2Calls++;
    const savedCap = state.nodeCap;
    state.nodeCap = Math.min(totalBudget, callStart + callCap);
    state.overCap = false;
    let result = null;
    let capped = false;
    for (let limit = h; limit <= maxDepth; limit++) {
      result = dfs2(cp0, ep0, sp0, 0, limit, lastFace, [], h);
      if (result || state.aborted || state.overCap) { capped = state.overCap; break; }
    }
    state.nodeCap = savedCap;
    state.overCap = false;
    if (result) { state.p2Found++; state.p2FoundNodes += state.nodes - callStart; }
    else if (capped) state.p2CapHits++;
    else { state.p2Exhausted++; state.p2ExhaustedNodes += state.nodes - callStart; }
    return result;
  }

  // One phase-1 solution found: try to complete it in phase 2.
  function onP1Solution(path) {
    state.solsThisLimit++;
    if (state.solsThisLimit > MAX_SOLUTIONS_PER_P1_LIMIT) { state.stopEnum = true; return; }
    const L1 = path.length;
    // Only phase-2 completions that beat the best solution found anywhere
    // (this call or an earlier orientation) are worth searching for.
    const maxD2 = Math.min(state.bestLen, globalBest) - L1 - 1;
    if (maxD2 < 0) return;
    const c1 = cloneCube(cube);
    applyMoves(c1, path);
    const lastFace = L1 > 0 ? moveFace(path[L1 - 1]) : -1;
    const p2 = phase2(cpIndexOf(c1), epUDIndexOf(c1), slicePermOf(c1), lastFace, maxD2, P2_NODE_CAP_PER_CALL);
    if (p2) {
      const total = path.concat(p2.map((o) => P2_MOVES[o]));
      if (total.length < state.bestLen) {
        state.best = total;
        state.bestLen = total.length;
      }
    }
  }

  function dfs1(tw, fl, sl, depth, limit, prevFace, path, h) {
    if (state.aborted || state.stopEnum || state.overCap) return;
    state.nodes++;
    if (state.nodes > state.nodeCap) {
      state.overCap = true;
      if (state.nodeCap >= totalBudget) state.aborted = true;
      return;
    }
    if (depth + h > limit) return;
    if (depth === limit) {
      if (tw === 0 && fl === 0 && sl === 0) onP1Solution(path.slice());
      return;
    }
    // Best-first successor order (same idea as phase 2): the most
    // promising prefixes are enumerated first, so the per-limit solution
    // cap keeps the best candidates instead of the lexicographically
    // first ones.
    const s = scr1(depth);
    for (let m = 0; m < 18; m++) {
      const tw1 = T.twistM[tw * 18 + m];
      const fl1 = T.flipM[fl * 18 + m];
      const sl1 = T.sliceM[sl * 18 + m];
      s.tw[m] = tw1; s.fl[m] = fl1; s.sl[m] = sl1;
      s.h[m] = Math.max(T.tfP[tw1 * 2048 + fl1], T.fsP[fl1 * 495 + sl1], T.tsP[tw1 * 495 + sl1]);
      s.ord[m] = m;
    }
    for (let i = 1; i < 18; i++) {
      const m = s.ord[i];
      const hv = s.h[m];
      let j = i - 1;
      while (j >= 0 && s.h[s.ord[j]] > hv) { s.ord[j + 1] = s.ord[j]; j--; }
      s.ord[j + 1] = m;
    }
    for (let k = 0; k < 18; k++) {
      const m = s.ord[k];
      if (moveFace(m) === prevFace) continue;
      path.push(m);
      dfs1(s.tw[m], s.fl[m], s.sl[m], depth + 1, limit, moveFace(m), path, s.h[m]);
      path.pop();
      if (state.aborted || state.stopEnum || state.overCap) return;
    }
  }

  const h0 = Math.max(T.tfP[tw0 * 2048 + fl0], T.fsP[fl0 * 495 + sl0], T.tsP[tw0 * 495 + sl0]);
  if (log) log({ type: 'start', h0, tw0, fl0, sl0 });
  for (let limit = h0; limit <= MAX_P1_DEPTH; limit++) {
    if (state.aborted) break;
    if (limit >= Math.min(state.bestLen, globalBest)) break;
    state.solsThisLimit = 0;
    state.stopEnum = false;
    const nodesBefore = state.nodes;
    dfs1(tw0, fl0, sl0, 0, limit, -1, [], h0);
    if (log) log({ type: 'p1limit', limit, nodes: state.nodes - nodesBefore, sols: state.solsThisLimit, bestLen: state.bestLen, aborted: state.aborted });
  }
  return {
    moves: state.best, nodes: state.nodes, bestLen: state.bestLen,
    p2Calls: state.p2Calls, p2CapHits: state.p2CapHits,
    p2Exhausted: state.p2Exhausted, p2Found: state.p2Found,
    p2FoundNodes: state.p2FoundNodes, p2ExhaustedNodes: state.p2ExhaustedNodes,
  };
}

// ---------------------------------------------------------------- symmetry
// The two-phase search is axis-dependent: phase 1 targets the subgroup
// defined by the U/D axis, so the same cube conjugated by a rotation
// (C* = rho^-1 . C . rho) is a genuinely different search problem with
// the same optimal length. Solving C* and mapping each move's face back
// through rot.invFace gives a solution of C of the SAME length — the
// conjugation is verified end-to-end by work/test-stage5.mjs.
// NOTE: relabelling the facelet string alone gives rho . C (left
// multiplication), which does NOT preserve solution length — that was
// the stage-4 failure. Conjugation is the correct symmetry.
// One orientation per U-axis (invFace[U] = the face now on top): 6 axes.
let ORIENTS = null;
export function orientations() {
  if (ORIENTS) return ORIENTS;
  const seen = new Map();
  for (const rot of allRotations()) {
    const top = rot.invFace[0];
    if (!seen.has(top)) seen.set(top, rot);
  }
  ORIENTS = [...seen.values()];
  return ORIENTS;
}

// Solve in every orientation with an equal share of the node budget and
// keep the shortest mapped-back solution. Every mapped solution is
// verified against the original cube before it is accepted.
export function solveCubeSym(cube, T, perOrientBudget) {
  const solvedStr = cubeToFacelet(solvedCube());
  let best = null;
  let bestLen = Infinity;
  for (const rot of orientations()) {
    const rho = faceletToCube(rotateFaceletString(solvedStr, rot));
    const cStar = composeStates(composeStates(invertState(rho), cube), rho);
    const r = solveCubeInternal(cStar, T, perOrientBudget, undefined, bestLen);
    if (!r.moves) continue;
    const mapped = r.moves.map((m) => rot.invFace[(m / 3) | 0] * 3 + (m % 3));
    const chk = cloneCube(cube);
    applyMoves(chk, mapped);
    if (!isSolved(chk)) continue;
    if (!best || mapped.length < best.length) { best = mapped; bestLen = mapped.length; }
  }
  return best;
}

// Diagnostic entry point (also used by the build tests): same solver with
// a per-event log callback. Not used by the graded run.
export function solveCubeDebug(cube, log) {
  const T = buildTables();
  return solveCubeInternal(cube, T, TOTAL_NODE_BUDGET_PER_CUBE, log);
}

export function solveCube(cube) {
  const T = buildTables();
  const best = solveCubeSym(cube, T, Math.floor(TOTAL_NODE_BUDGET_PER_CUBE / 6));
  if (best) return best;
  // Fallback: a second, genuinely larger search (fresh state, 4x the
  // budget). A scramble always has a two-phase solution, so this is
  // only a safety net — but an instance must never be left unanswered.
  const r2 = solveCubeInternal(cube, T, TOTAL_NODE_BUDGET_PER_CUBE * 4);
  if (!r2.moves) throw new Error('no solution found within node budget');
  return r2.moves;
}

// ---------------------------------------------------------------- runner
function main() {
  const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildTables();
  const ids = readdirSync(INPUT).sort();
  for (const id of ids) {
    const s = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim();
    const cube = faceletToCube(s);
    const moves = solveCube(cube);
    mkdirSync(join(OUTPUT, id), { recursive: true });
    writeFileSync(join(OUTPUT, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

const isMain = process.argv[1]
  ? import.meta.url === pathToFileURL(process.argv[1]).href
  : false;
if (isMain) main();
