// Rubik's Cube solver — two-phase (Kociemba), approach A: deeper phase 1 + bigger
// combined pruning tables. Written from scratch for the make.fun bounty
// rubiks-cube-solver-01-run-20261129. Node 22, stdlib only, no network, no clock.
//
// Design:
//  * Cubie model (cp/co/ep/eo). The 18 moves are the competition's own move
//    definitions (kit program/generator/subject/cube.mjs, BASIC) — the puzzle's
//    rules, used as data; everything else below is my own implementation.
//  * Phase 1 reaches the subgroup H (all edges and corners oriented, the four
//    middle-slice edges in the middle layer). Coordinates: twist (3^7),
//    flip (2^11), slice (C(12,4)). Pruning: ONE combined twist+flip table
//    (2187*2048 = 4,479,744 entries, exact BFS distance in the product space)
//    plus the slice table; heuristic = max of the two.
//  * Phase 2 solves inside H with moves {U,D}x{,2,'} + {R2,L2,F2,B2}.
//    Coordinates: corner permutation (8!), edge permutation of the 8 non-slice
//    edges (8!), slice permutation (4!). Pruning: two combined tables
//    sliceCorn (24*40320) and sliceEdge (24*40320); heuristic = max.
//  * Search is IDA* over both phases, ordered by total length, cut off only by
//    a fixed NODE budget (never the wall clock), so two runs are byte-identical.
//  * A compression pass merges adjacent same-face moves across the phase
//    boundary and is verified by replaying the moves on the cube.
//
// Budget: one wall-clock budget of 60 s for 10 cubes in the sandbox (1 CPU,
// 512 MB). Tables are built once per run at startup; the node budget below is
// tuned so the whole run stays well inside 60 s on one CPU.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube definition (kit subject data: faces, cubie numbering, BASIC moves)
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

// The six face turns as cubie permutations and orientation changes.
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet layout (Kociemba order, U R F D L B, row by row). Used to translate
// cube.txt into cubies.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// ---------------------------------------------------------------------------
// Tunables (node budget is the only cutoff: deterministic by construction)
// ---------------------------------------------------------------------------

const MAX_D1 = 18;          // deepest phase-1 level tried (approach A)
const MAX_D2 = 12;          // deepest phase-2 suffix tried in the main loop
const MAX_D2_FALLBACK = 16; // deeper phase-2 suffix, only if the main loop fails
const NODES_PER_CUBE = 45_000_000; // node budget per cube (carryover rolls on)

// ---------------------------------------------------------------------------
// Small combinatorics helpers
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 4; k++) {
    if (k === 0) CNK[n][k] = 1;
    else if (n < k) CNK[n][k] = 0;
    else if (n === k) CNK[n][k] = 1;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

// Permutation of 8 (Lehmer code) <-> index 0..40319.
function perm8ToIndex(p) {
  let idx = 0;
  for (let i = 0; i < 7; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[7 - i];
  }
  return idx;
}
function indexToPerm8(idx, out) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    out[i] = avail.splice(q, 1)[0];
  }
  return out;
}

// Permutation of 4 <-> index 0..23.
function perm4ToIndex(p) {
  let idx = 0;
  for (let i = 0; i < 3; i++) {
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[3 - i];
  }
  return idx;
}
function indexToPerm4(idx, out) {
  const avail = [0, 1, 2, 3];
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    out[i] = avail.splice(q, 1)[0];
  }
  return out;
}

// Twist: co[0..6] base-3 (co[7] is forced by the sum). Flip: eo[0..10] base-2.
function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function flipOf(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}
// Slice: index of the 4 positions holding slice edges (ep value >= 8).
// Ranked on q = 11 - pos so the solved cube (slice edges at positions
// 8,9,10,11) has index 0, like every other coordinate: idx = sum over the
// four slice edges, in increasing q, of C(q, 1..4).
function sliceOf(ep) {
  let idx = 0, k = 0;
  for (let pos = 11; pos >= 0; pos--) {
    if (ep[pos] >= 8) { idx += CNK[11 - pos][k + 1]; k++; }
  }
  return idx;
}
function slicePositions(idx, out) {
  // Greedy decode of the ranking above; out holds the four positions, ascending.
  let k = 4, n = 0;
  const qs = [];
  for (let q = 11; q >= 0 && k > 0; q--) {
    if (CNK[q][k] <= idx) { idx -= CNK[q][k]; qs[n++] = q; k--; }
  }
  for (let i = 0; i < 4; i++) out[i] = 11 - qs[3 - i];
  return out;
}

// ---------------------------------------------------------------------------
// Second axis: face RELABELING (not a rotation). A whole-cube rotation is not
// valid in the fixed-centre cubie model (it moves the centres, leaving the
// reachable orbit, so the rotated cube is unsolvable). Relabeling instead
// renames faces and facelet positions consistently -- pi: U->F, F->D, D->B,
// B->U, R->R, L->L -- which preserves the solved cube and maps the cube
// group to itself: a scramble S becomes pi(S), and a solution of the
// relabeled cube maps back through pi^-1. The relabeled cube's phase-1
// subgroup (U/D axis) is the original cube's F/B-axis subgroup, so solving
// it explores a different population of subgroup states.
// (Verified offline: relabel(solved)==solved, relabel^4==id,
// relabel(scramble S)==scramble pi(S), and round-trip solves check out.)
// ---------------------------------------------------------------------------

// Facelet-position permutation for pi (from the net geometry).
function buildPiPos(rules) {
  const pos = new Int8Array(54);
  const fb = (face, r, c) => FACES.indexOf(face) * 9 + r * 3 + c;
  for (const [face, fn] of Object.entries(rules)) {
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const [f2, r2, c2] = fn(r, c);
      pos[fb(face, r, c)] = fb(f2, r2, c2);
    }
  }
  return pos;
}
// The axes tried, in order. Axis 0 is the identity (U/D phase-1 axis); the
// other relabels the cube so the same solver explores the F/B phase-1 axis.
// (A third axis was tried and dropped: splitting the budget three ways cost
// more depth than the extra population was worth.)
const AXES = [
  {
    name: 'UD',
    pos: buildPiPos({ U: (r, c) => ['U', r, c], R: (r, c) => ['R', r, c], F: (r, c) => ['F', r, c], D: (r, c) => ['D', r, c], L: (r, c) => ['L', r, c], B: (r, c) => ['B', r, c] }),
    letter: ['U', 'R', 'F', 'D', 'L', 'B'],
    unrot: [0, 1, 2, 3, 4, 5],
  },
  {
    name: 'FB',
    pos: buildPiPos({ U: (r, c) => ['F', r, c], F: (r, c) => ['D', r, c], D: (r, c) => ['B', 2 - r, 2 - c], B: (r, c) => ['U', 2 - r, 2 - c], R: (r, c) => ['R', 2 - c, r], L: (r, c) => ['L', c, 2 - r] }),
    letter: ['F', 'R', 'D', 'B', 'L', 'U'], // pi(U)=F, pi(R)=R, pi(F)=D, pi(D)=B, pi(L)=L, pi(B)=U
    unrot: [5, 1, 0, 2, 4, 3], // U->B, R->R, F->U, D->F, L->L, B->D
  },
];

function relabelCube(cube, ax) {
  if (ax === 0) return cube;
  const a = AXES[ax];
  const s = toFacelets(cube);
  const out = new Array(54);
  for (let p = 0; p < 54; p++) out[a.pos[p]] = a.letter[FACES.indexOf(s[p])];
  const rel = fromFacelets(out.join(''));
  if (rel === null) throw new Error('relabeling produced no cube');
  return rel;
}
function unrotateMoves(moves, ax) {
  if (ax === 0) return moves;
  const u = AXES[ax].unrot;
  return moves.map((m) => u[(m / 3) | 0] * 3 + (m % 3));
}
function verifyMoves(cube, moves) {
  const st = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
  for (const m of moves) applyMoveInPlace(st, m);
  return isSolved(st);
}

// ---------------------------------------------------------------------------
// Cubie helpers
// ---------------------------------------------------------------------------

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

/** The facelet string of a cubie state (the inverse of fromFacelets). */
function toFacelets(st) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + st.co[i]) % 3]] = CORNER_COLOR[st.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + st.eo[i]) % 2]] = EDGE_COLOR[st.ep[i]][n];
  return out.join('');
}

// Apply one move (0..17) to a cubie state, in place, following cube.mjs's
// multiply convention: new[ to ] = old[ move[to] ] (+ orientation delta).
function applyMoveInPlace(st, m) {
  const face = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    const cp = st.cp, co = st.co, ep = st.ep, eo = st.eo;
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { const from = face.cp[to]; ncp[to] = cp[from]; nco[to] = (co[from] + face.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = face.ep[to]; nep[to] = ep[from]; neo[to] = (eo[from] + face.eo[to]) % 2; }
    st.cp = ncp; st.co = nco; st.ep = nep; st.eo = neo;
  }
}
function isSolved(st) {
  for (let i = 0; i < 8; i++) if (st.cp[i] !== i || st.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}
function moveName(m) { return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]; }

// Merge adjacent same-face moves (saves a move across the phase boundary).
function compress(moves) {
  const out = [];
  for (const m of moves) {
    const top = out.length - 1;
    if (top >= 0 && (out[top] / 3 | 0) === (m / 3 | 0)) {
      const sum = ((out[top] % 3) + 1 + (m % 3) + 1) % 4;
      if (sum === 0) out.pop();
      else out[top] = (m / 3 | 0) * 3 + (sum - 1);
    } else out.push(m);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Coordinate move tables (built once, from the BASIC moves)
// ---------------------------------------------------------------------------

// Per-move cubie deltas for the 18 moves, derived by composing BASIC turns.
const M_CP = new Int8Array(18 * 8), M_CO = new Int8Array(18 * 8);
const M_EP = new Int8Array(18 * 12), M_EO = new Int8Array(18 * 12);
{
  for (let m = 0; m < 18; m++) {
    const st = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
    applyMoveInPlace(st, m);
    // st is the move as a cube; a move's table entry: new[to] = old[tab[to]].
    // Applying move m to cube c gives cp'[to] = c.cp[st.cp[to]]? No: applyMoveInPlace
    // already multiplied, so st.cp IS the permutation "from" array for move m.
    for (let i = 0; i < 8; i++) { M_CP[m * 8 + i] = st.cp[i]; M_CO[m * 8 + i] = st.co[i]; }
    for (let i = 0; i < 12; i++) { M_EP[m * 12 + i] = st.ep[i]; M_EO[m * 12 + i] = st.eo[i]; }
  }
}

// Phase-2 moves (10): U,U2,U', D,D2,D', R2, L2, F2, B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const FACE_OF = new Int8Array(18);
for (let m = 0; m < 18; m++) FACE_OF[m] = (m / 3) | 0;
// Opposite faces commute: allow an opposite-face pair only in increasing face
// order (U before D, R before L, F before B) to avoid duplicate sequences.
// Faces are U=0 R=1 F=2 D=3 L=4 B=5, so the opposite of f is (f+3)%6.
// Precomputed per previous face (index prevFace+1, so -1 maps to 0): the
// moves that may follow it, in order.
function skipMove(m, prevFace) {
  const f = FACE_OF[m];
  if (f === prevFace) return true;
  if (prevFace >= 0 && f === ((prevFace + 3) % 6) && f < prevFace) return true;
  return false;
}
const ALLOW1 = []; // [prevFace+1] -> list of the 18 moves allowed after it
const ALLOW2 = []; // [prevFace+1] -> list of phase-2 move indices allowed after it
for (let pf = -1; pf < 6; pf++) {
  const a1 = [], a2 = [];
  for (let m = 0; m < 18; m++) if (!skipMove(m, pf)) a1.push(m);
  for (let j = 0; j < 10; j++) if (!skipMove(P2[j], pf)) a2.push(j);
  ALLOW1[pf + 1] = a1;
  ALLOW2[pf + 1] = a2;
}

let TW_MOVE, FL_MOVE, SL_MOVE;       // phase 1: [coord * 18 + m]
let CP_MOVE, EP_MOVE, SP_MOVE;       // phase 2: [coord * 10 + j]
let TF_PRUN, SL_PRUN, TS_PRUN, FS_PRUN, SC_PRUN, SE_PRUN; // pruning tables

function buildMoveTables() {
  TW_MOVE = new Uint16Array(2187 * 18);
  FL_MOVE = new Uint16Array(2048 * 18);
  SL_MOVE = new Uint16Array(495 * 18);
  CP_MOVE = new Uint16Array(40320 * 10);
  EP_MOVE = new Uint16Array(40320 * 10);
  SP_MOVE = new Uint8Array(24 * 10);

  const co = new Array(8), eo = new Array(12), ep = new Array(12);
  const cp = new Array(8), p8 = new Array(8), p4 = new Array(4), spos = new Array(4);
  // Twist.
  for (let t = 0; t < 2187; t++) {
    let x = t, sum = 0;
    for (let i = 6; i >= 0; i--) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const nco = [0, 0, 0, 0, 0, 0, 0, 0];
      for (let to = 0; to < 8; to++) nco[to] = (co[M_CP[m * 8 + to]] + M_CO[m * 8 + to]) % 3;
      TW_MOVE[t * 18 + m] = twistOf(nco);
    }
  }
  // Flip.
  for (let v = 0; v < 2048; v++) {
    let x = v, sum = 0;
    for (let i = 10; i >= 0; i--) { eo[i] = x % 2; sum += eo[i]; x = (x / 2) | 0; }
    eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      const neo = new Array(12);
      for (let to = 0; to < 12; to++) neo[to] = (eo[M_EP[m * 12 + to]] + M_EO[m * 12 + to]) % 2;
      FL_MOVE[v * 18 + m] = flipOf(neo);
    }
  }
  // Slice (positions of the 4 slice edges).
  for (let s = 0; s < 495; s++) {
    slicePositions(s, spos);
    // Only which positions hold slice edges matters for this coordinate, so
    // fill the other 8 positions with the UD edges in position order.
    let u2 = 0;
    for (let i = 0; i < 12; i++) ep[i] = -1;
    for (let k = 0; k < 4; k++) ep[spos[k]] = 8 + k;
    for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = u2++;
    for (let m = 0; m < 18; m++) {
      const nep = new Array(12);
      for (let to = 0; to < 12; to++) nep[to] = ep[M_EP[m * 12 + to]];
      SL_MOVE[s * 18 + m] = sliceOf(nep);
    }
  }
  // Phase-2 coordinates (10 moves each).
  for (let c = 0; c < 40320; c++) {
    indexToPerm8(c, cp);
    for (let j = 0; j < 10; j++) {
      const m = P2[j];
      const ncp = new Array(8);
      for (let to = 0; to < 8; to++) ncp[to] = cp[M_CP[m * 8 + to]];
      CP_MOVE[c * 10 + j] = perm8ToIndex(ncp);
    }
  }
  for (let e = 0; e < 40320; e++) {
    indexToPerm8(e, p8);
    for (let j = 0; j < 10; j++) {
      const m = P2[j];
      const nep = new Array(8);
      for (let to = 0; to < 8; to++) nep[to] = p8[M_EP[m * 12 + to]];
      EP_MOVE[e * 10 + j] = perm8ToIndex(nep);
    }
  }
  for (let s = 0; s < 24; s++) {
    indexToPerm4(s, p4);
    for (let j = 0; j < 10; j++) {
      const m = P2[j];
      const nsp = new Array(4);
      for (let to = 0; to < 4; to++) nsp[to] = p4[M_EP[m * 12 + 8 + to] - 8];
      SP_MOVE[s * 10 + j] = perm4ToIndex(nsp);
    }
  }
}

// Breadth-first distances over a coordinate space.
// size: number of states; moves: per-state move table [state*nMoves + j];
// start 0; returns Uint8Array distances (255 = unreachable, never happens here).
function bfsPrun(size, nMoves, moveTable) {
  const dist = new Uint8Array(size).fill(255);
  const q = new Int32Array(size);
  let head = 0, tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s] + 1;
    const base = s * nMoves;
    for (let j = 0; j < nMoves; j++) {
      const ns = moveTable[base + j];
      if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; }
    }
  }
  return dist;
}

// Combined twist+flip table: index = twist*2048 + flip. BFS over the product
// space with the 18 moves; each transition consults both coordinate tables.
function buildTwistFlipPrun() {
  const N = 2187 * 2048;
  const dist = new Uint8Array(N).fill(255);
  const q = new Int32Array(N);
  let head = 0, tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s] + 1;
    const t = (s / 2048) | 0, v = s & 2047;
    const tb = t * 18, vb = v * 18;
    for (let m = 0; m < 18; m++) {
      const ns = TW_MOVE[tb + m] * 2048 + FL_MOVE[vb + m];
      if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; }
    }
  }
  return dist;
}

function buildPruningTables() {
  TF_PRUN = buildTwistFlipPrun();
  SL_PRUN = bfsPrun(495, 18, SL_MOVE);
  // Combined orientation+slice tables: they capture how fixing the
  // orientation disturbs the slice and vice versa, so max(TF, TS, FS) is a
  // strictly stronger phase-1 heuristic than max(TF, SL).
  TS_PRUN = bfsCombined(2187, 495, 18, TW_MOVE, SL_MOVE);
  FS_PRUN = bfsCombined(2048, 495, 18, FL_MOVE, SL_MOVE);
  // Phase 2: combined slice+corner and slice+edge tables, index = sp*40320 + perm.
  SC_PRUN = bfsCombined(24, 40320, 10, SP_MOVE, CP_MOVE);
  SE_PRUN = bfsCombined(24, 40320, 10, SP_MOVE, EP_MOVE);
}

// BFS over (a, b) product space: index = a*B + b; moves act on both coords.
function bfsCombined(A, B, nMoves, moveA, moveB) {
  const N = A * B;
  const dist = new Uint8Array(N).fill(255);
  const q = new Int32Array(N);
  let head = 0, tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s] + 1;
    const a = (s / B) | 0, b = s % B;
    const ab = a * nMoves, bb = b * nMoves;
    for (let j = 0; j < nMoves; j++) {
      const ns = moveA[ab + j] * B + moveB[bb + j];
      if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; }
    }
  }
  return dist;
}

// ---------------------------------------------------------------------------
// Search (IDA*, node budget only — deterministic)
// ---------------------------------------------------------------------------

let nodes = 0;          // nodes spent in the current cube's search
let nodeLimit = 0;      // budget for the current cube
let budgetOut = false;  // set when the budget is exhausted mid-search
let maxD2 = MAX_D2;     // phase-2 depth cap (raised only by the fallback)
// Debug counters (no effect on the search).
let cntNodes1 = 0, cntNodes2 = 0, cntH = 0, cntP2Ok = 0, cntP2Fail = 0;
let cntD2 = [];

const path1 = new Int8Array(24); // current phase-1 prefix
const path2 = new Int8Array(20); // current phase-2 suffix
let bestLen = 99;
let bestMoves = null;
let lastLevel = -1; // deepest phase-1 level started (debug only)

// Initial cubie state of the cube being solved (for replaying phase-1 prefixes).
let INIT = null;

function faceOf(m) { return FACE_OF[m]; }

// Phase-2 DFS, depth-limited to maxDepth. Returns 1 when a solution was
// recorded, 0 when the tree was exhausted, -1 when the node budget ran out.
function dfs2Search(depth, maxDepth, cp, ep, sp, prevFace, d1) {
  nodes++;
  cntNodes2++;
  if (nodes > nodeLimit) { budgetOut = true; return -1; }
  const h = SC_PRUN[sp * 40320 + cp] > SE_PRUN[sp * 40320 + ep] ? SC_PRUN[sp * 40320 + cp] : SE_PRUN[sp * 40320 + ep];
  if (depth + h > maxDepth) return 0;
  if (h === 0) {
    const total = d1 + depth;
    if (total < bestLen) {
      bestLen = total;
      bestMoves = Array.from(path1.slice(0, d1)).concat(Array.from(path2.slice(0, depth)));
    }
    return 1;
  }
  if (depth === maxDepth) return 0;
  const allowed = ALLOW2[prevFace + 1];
  for (let a = 0; a < allowed.length; a++) {
    const j = allowed[a];
    const m = P2[j];
    path2[depth] = m;
    const r = dfs2Search(depth + 1, maxDepth, CP_MOVE[cp * 10 + j], EP_MOVE[ep * 10 + j], SP_MOVE[sp * 10 + j], FACE_OF[m], d1);
    if (r !== 0) return r;
    if (budgetOut) return -1;
  }
  return 0;
}

// Phase-2 search from a subgroup state: iterative deepening over the suffix
// length, so the first solution found is the SHORTEST suffix for this state.
function dfs2(cp, ep, sp, maxDepth, d1) {
  const h0 = SC_PRUN[sp * 40320 + cp] > SE_PRUN[sp * 40320 + ep] ? SC_PRUN[sp * 40320 + cp] : SE_PRUN[sp * 40320 + ep];
  for (let d2 = h0; d2 <= maxDepth; d2++) {
    const r = dfs2Search(0, d2, cp, ep, sp, -1, d1);
    if (r !== 0) return r;
    if (budgetOut) return -1;
  }
  return 0;
}

// Coordinates of the subgroup state reached by path1[0..d1).
// Allocation-free: replays the prefix on scratch cubie arrays.
const SG_CP = new Int8Array(8), SG_EP = new Int8Array(12);
const SG_TMP8 = new Int8Array(8), SG_TMP12 = new Int8Array(12);
function subgroupCoords(d1) {
  for (let i = 0; i < 8; i++) SG_CP[i] = INIT.cp[i];
  for (let i = 0; i < 12; i++) SG_EP[i] = INIT.ep[i];
  for (let k = 0; k < d1; k++) {
    const m = path1[k];
    for (let to = 0; to < 8; to++) SG_TMP8[to] = SG_CP[M_CP[m * 8 + to]];
    for (let to = 0; to < 8; to++) SG_CP[to] = SG_TMP8[to];
    for (let to = 0; to < 12; to++) SG_TMP12[to] = SG_EP[M_EP[m * 12 + to]];
    for (let to = 0; to < 12; to++) SG_EP[to] = SG_TMP12[to];
  }
  const cp = perm8ToIndex(SG_CP);
  const ep8 = SG_TMP8;
  for (let i = 0; i < 8; i++) ep8[i] = SG_EP[i];
  const ep = perm8ToIndex(ep8);
  const sp4 = SG_TMP12;
  for (let i = 0; i < 4; i++) sp4[i] = SG_EP[8 + i] - 8;
  const sp = perm4ToIndex(sp4);
  return { cp, ep, sp };
}

// Phase-1 DFS, iterative deepening: maxDepth is the current level d1.
// Phase 2 is attempted only at depth == maxDepth, on subgroup states: a
// subgroup state at a shallower depth was already tried at its own level
// (with a room at least as large), so retrying it here would be pure waste.
// Returns 1 when a solution improving on bestLen was recorded, 0 when the
// level's tree was exhausted, -1 when the node budget ran out.
function dfs1(depth, maxDepth, tw, fl, sl, prevFace) {
  nodes++;
  cntNodes1++;
  if (nodes > nodeLimit) { budgetOut = true; return -1; }
  // Phase-1 heuristic: max of the three combined tables. Prune as soon as
  // any single table already exceeds the remaining depth (saves lookups).
  let h = TF_PRUN[tw * 2048 + fl];
  if (depth + h > maxDepth) return 0;
  const ts = TS_PRUN[tw * 495 + sl];
  if (ts > h) { h = ts; if (depth + h > maxDepth) return 0; }
  const fs = FS_PRUN[fl * 495 + sl];
  if (fs > h) { h = fs; if (depth + h > maxDepth) return 0; }
  if (depth === maxDepth) {
    if (h !== 0) return 0;
    cntH++;
    // In the subgroup: try phase 2, only if it can still improve the best.
    const room = bestLen - 1 - depth;
    if (room < 0) return 0;
    const { cp, ep, sp } = subgroupCoords(depth);
    const r = dfs2(cp, ep, sp, room < maxD2 ? room : maxD2, depth);
    if (r === 1) { cntP2Ok++; cntD2.push(bestLen - depth); }
    else if (r === 0) cntP2Fail++;
    if (r === -1) return -1;
    if (budgetOut) return -1;
    return 0; // recorded or not: keep exploring this level for a better one
  }
  const allowed = ALLOW1[prevFace + 1];
  const twB = tw * 18, flB = fl * 18, slB = sl * 18;
  for (let a = 0; a < allowed.length; a++) {
    const m = allowed[a];
    path1[depth] = m;
    const r = dfs1(depth + 1, maxDepth, TW_MOVE[twB + m], FL_MOVE[flB + m], SL_MOVE[slB + m], FACE_OF[m]);
    if (r === -1) return -1;
    if (budgetOut) return -1;
  }
  return 0;
}

function solveCube(cube, budget) {
  INIT = cube;
  nodes = 0;
  nodeLimit = budget;
  budgetOut = false;
  bestLen = 99;
  bestMoves = null;
  maxD2 = MAX_D2;
  cntNodes1 = 0; cntNodes2 = 0; cntH = 0; cntP2Ok = 0; cntP2Fail = 0; cntD2 = [];
  const tw0 = twistOf(cube.co), fl0 = flipOf(cube.eo), sl0 = sliceOf(cube.ep);
  let h0 = TF_PRUN[tw0 * 2048 + fl0];
  const ts0 = TS_PRUN[tw0 * 495 + sl0];
  if (ts0 > h0) h0 = ts0;
  const fs0 = FS_PRUN[fl0 * 495 + sl0];
  if (fs0 > h0) h0 = fs0;
  // Iterative deepening on the phase-1 depth: level d1 enumerates every
  // phase-1 prefix of length d1 (pruned by the combined tables) and tries
  // phase 2 on each subgroup state it ends in, keeping the best total.
  // A level can only improve the best when d1 < bestLen (total = d1 + d2
  // with d2 >= 0), so the loop stops there; deeper levels are reached
  // only while budget remains.
  for (let d1 = h0; d1 <= MAX_D1 && d1 < bestLen && !budgetOut; d1++) {
    lastLevel = d1;
    dfs1(0, d1, tw0, fl0, sl0, -1);
  }
  // Fallback: if no solution at all was found, allow a deeper phase-2 suffix.
  if (!bestMoves && !budgetOut) {
    maxD2 = MAX_D2_FALLBACK;
    for (let d1 = h0; d1 <= MAX_D1 && d1 < bestLen && !budgetOut; d1++) {
      lastLevel = d1;
      dfs1(0, d1, tw0, fl0, sl0, -1);
    }
  }
  if (!bestMoves) return null;
  const comp = compress(bestMoves);
  // Verify the compressed solution on the cube; fall back if it ever fails.
  const st = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
  for (const m of comp) applyMoveInPlace(st, m);
  if (isSolved(st)) return comp;
  return bestMoves;
}

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

function main() {
  buildMoveTables();
  buildPruningTables();
  if (process.env.V2A_DEBUG) {
    const stats = (a) => { let mx = 0, un = 0; for (const v of a) { if (v > mx) mx = v; if (v === 255) un++; } return 'max=' + mx + ' unvisited=' + un; };
    console.error('[dbg] TF_PRUN ' + stats(TF_PRUN) + ' | SL_PRUN ' + stats(SL_PRUN) + ' | TS_PRUN ' + stats(TS_PRUN) + ' | FS_PRUN ' + stats(FS_PRUN) + ' | SC_PRUN ' + stats(SC_PRUN) + ' | SE_PRUN ' + stats(SE_PRUN));
  }
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  let carry = 0;
  for (const id of readdirSync(I).sort()) {
    let solution = '';
    try {
      const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
      if (cube === null) throw new Error(id + '/cube.txt names no cube');
      // Try each axis in turn with an equal share of the cube's budget
      // (plus carryover); the shortest verified solution wins. Leftover
      // budget rolls to the next axis and then to the next cube.
      const share = (NODES_PER_CUBE / AXES.length) | 0;
      let best = null;
      const axisLens = [];
      let totalNodes = 0;
      for (let ax = 0; ax < AXES.length; ax++) {
        const movesAx = solveCube(relabelCube(cube, ax), share + carry);
        const used = nodes;
        totalNodes += used;
        carry = share + carry - used;
        if (carry < 0) carry = 0;
        let cand = null;
        if (movesAx) {
          cand = unrotateMoves(movesAx, ax);
          if (!verifyMoves(cube, cand)) cand = null;
        }
        axisLens.push(cand ? cand.length : null);
        if (cand && (!best || cand.length < best.length)) best = cand;
      }
      const moves = best;
      if (moves) solution = moves.map(moveName).join(' ');
      if (process.env.V2A_DEBUG) console.error('[dbg] ' + id + ' nodes=' + totalNodes + ' bestLen=' + (moves ? moves.length : 'null') + ' lastLevel=' + lastLevel + ' axes=' + JSON.stringify(axisLens));
    } catch (e) {
      if (process.env.V2A_DEBUG) console.error('[dbg] ' + id + ' ERROR: ' + (e && e.stack || e));
      solution = '';
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), solution + '\n');
  }
}

main();
