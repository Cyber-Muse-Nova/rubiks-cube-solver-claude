// Rubik's Cube solver: a two-phase (Kociemba-style) search written from scratch for Node 22.
//
// Reads /input/<id>/cube.txt (54 facelets, faces U R F D L B), writes /output/<id>/solution.txt.
// The geometry (facelet positions, face turns, whole-cube rotations) is derived from 3D coordinates,
// so no hand-typed move tables are needed. To find short solutions the search runs on six versions
// of each cube (three axis orientations, each also inverted) and keeps tightening the length bound.
// The search stops on a fixed node budget, never on the clock, so two runs write the same bytes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const TOTAL_BUDGET = 28_000_000; // search nodes for the whole set: a fixed amount of work, never a clock
const FULL_MARKS = 14;           // par is at least 14 (scrambles of 16 to 18 moves, less two), so 14 moves always earns full marks

// ---------------------------------------------------------------- geometry
const FACES = 'URFDLB';
const NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];

function faceletPos(face, r, c) {
  switch (face) {
    case 0: return [c - 1, 1, r - 1];   // U: B at the top of its picture
    case 1: return [1, 1 - r, 1 - c];   // R: F on the left
    case 2: return [c - 1, 1 - r, 1];   // F
    case 3: return [c - 1, -1, 1 - r];  // D: F at the top of its picture
    case 4: return [-1, 1 - r, c - 1];  // L: B on the left
    default: return [1 - c, 1 - r, -1]; // B: R on the left
  }
}

const POS = [];
const NRM = [];
for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { POS.push(faceletPos(f, r, c)); NRM.push(NORMAL[f]); }
const key = (p, n) => p.join(',') + '|' + n.join(',');
const INDEX = new Map();
for (let i = 0; i < 54; i++) INDEX.set(key(POS[i], NRM[i]), i);
const faceOfNormal = (n) => NORMAL.findIndex((v) => v[0] === n[0] && v[1] === n[1] && v[2] === n[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// A clockwise quarter turn seen from the tip of n: v -> -(n x v) + n (n . v).
const quarter = (n) => (v) => { const x = cross(n, v); const d = dot(n, v); return [-x[0] + n[0] * d, -x[1] + n[1] * d, -x[2] + n[2] * d]; };
// The whole-cube rotation about the URF-DBL axis: R -> U -> F -> R.
const spin = (v) => [v[2], v[0], v[1]];

// Facelet permutation of one clockwise face turn: dst[j] = src[i].
function turnPerm(face) {
  const n = NORMAL[face];
  const rot = quarter(n);
  const perm = new Int32Array(54);
  for (let i = 0; i < 54; i++) {
    if (dot(POS[i], n) === 1) perm[INDEX.get(key(rot(POS[i]), rot(NRM[i])))] = i;
    else perm[i] = i;
  }
  return perm;
}

// A facelet string rotated as a whole cube by `rot`, its colours renamed to the faces they now sit on.
// The facelet and colour maps of each rotation are worked out once, on first use.
const ROT_MAPS = new Map();
function rotateFacelets(s, rot) {
  let r = ROT_MAPS.get(rot);
  if (!r) {
    r = {
      to: Int32Array.from({ length: 54 }, (_, i) => INDEX.get(key(rot(POS[i]), rot(NRM[i])))),
      colour: [0, 1, 2, 3, 4, 5].map((f) => FACES[faceOfNormal(rot(NORMAL[f]))]),
    };
    ROT_MAPS.set(rot, r);
  }
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[r.to[i]] = r.colour[FACES.indexOf(s[i])];
  return out.join('');
}

// ---------------------------------------------------------------- cubies
const CORNERS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGES = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
function stickers(name) {
  const fs = [...name].map((ch) => FACES.indexOf(ch));
  const p = [0, 0, 0];
  for (const f of fs) for (let k = 0; k < 3; k++) p[k] += NORMAL[f][k];
  return fs.map((f) => INDEX.get(key(p, NORMAL[f])));
}
const CF = CORNERS.map(stickers);
const EF = EDGES.map(stickers);

function cubieFromFacelets(s) {
  const cp = [], co = [], ep = [], eo = [];
  for (let i = 0; i < 8; i++) {
    let o = 0;
    while (o < 3 && s[CF[i][o]] !== 'U' && s[CF[i][o]] !== 'D') o++;
    if (o === 3) return null;
    const a = s[CF[i][o]], b = s[CF[i][(o + 1) % 3]], c = s[CF[i][(o + 2) % 3]];
    const j = CORNERS.findIndex((n) => n[0] === a && n[1] === b && n[2] === c);
    if (j < 0) return null;
    cp.push(j); co.push(o);
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = EDGES.findIndex((n) => n[0] === a && n[1] === b), o = 0;
    if (j < 0) { j = EDGES.findIndex((n) => n[0] === b && n[1] === a); o = 1; }
    if (j < 0) return null;
    ep.push(j); eo.push(o);
  }
  return { cp, co, ep, eo };
}

const SOLVED = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
const applyPerm = (s, perm) => { let o = ''; for (let i = 0; i < 54; i++) o += s[perm[i]]; return o; };

// The 18 moves (face * 3 + power: quarter, half, counter-quarter) as cubie maps, read off the turned solved cube.
const TURN = [0, 1, 2, 3, 4, 5].map(turnPerm);
const MOVE = [];
for (let f = 0; f < 6; f++) {
  let s = SOLVED;
  for (let p = 0; p < 3; p++) { s = applyPerm(s, TURN[f]); MOVE.push(cubieFromFacelets(s)); }
}

// state * move: position i receives what was at move.cp[i].
function mulCorners(cp, co, m) {
  const ncp = new Array(8), nco = new Array(8);
  for (let i = 0; i < 8; i++) { ncp[i] = cp[m.cp[i]]; nco[i] = (co[m.cp[i]] + m.co[i]) % 3; }
  return [ncp, nco];
}
function mulEdges(ep, eo, m) {
  const nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 12; i++) { nep[i] = ep[m.ep[i]]; neo[i] = (eo[m.ep[i]] + m.eo[i]) % 2; }
  return [nep, neo];
}
function inverseCubie(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------- coordinates
function permIndex(a, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++; idx = idx * (n - i) + c; }
  return idx;
}
function permFromIndex(idx, n) {
  const digits = new Array(n);
  for (let i = n - 1; i >= 0; i--) { digits[i] = idx % (n - i); idx = Math.floor(idx / (n - i)); }
  const avail = []; for (let i = 0; i < n; i++) avail.push(i);
  return digits.map((d) => avail.splice(d, 1)[0]);
}
const twistOf = (co) => { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; };
function coFromTwist(t) {
  const co = new Array(8); let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; s += co[i]; t = Math.floor(t / 3); }
  co[7] = (3 - (s % 3)) % 3; return co;
}
const flipOf = (eo) => { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + eo[i]; return t; };
function eoFromFlip(t) {
  const eo = new Array(12); let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = t % 2; s += eo[i]; t = Math.floor(t / 2); }
  eo[11] = s % 2; return eo;
}
const BINOM = []; for (let n = 0; n < 13; n++) { BINOM.push([]); for (let k = 0; k < 13; k++) BINOM[n].push(k === 0 ? 1 : n === 0 ? 0 : BINOM[n - 1][k - 1] + BINOM[n - 1][k]); }
// Where the four slice edges (FR FL BL BR) sit, and in which order: comb * 24 + perm.
function sliceSortedOf(ep) {
  let comb = 0, k = 0; const order = [];
  for (let pos = 0; pos < 12; pos++) if (ep[pos] >= 8) { k++; comb += BINOM[pos][k]; order.push(ep[pos] - 8); }
  return comb * 24 + permIndex(order, 4);
}
function epFromSliceSorted(ss) {
  let comb = Math.floor(ss / 24);
  const order = permFromIndex(ss % 24, 4);
  const at = [];
  for (let k = 4, pos = 11; k > 0; pos--) if (BINOM[pos][k] <= comb) { comb -= BINOM[pos][k]; at.unshift(pos); k--; }
  const ep = new Array(12); let other = 0, n = 0;
  for (let pos = 0; pos < 12; pos++) ep[pos] = at.includes(pos) ? 8 + order[n++] : other++;
  return ep;
}
const SLICE_SOLVED = Math.floor(sliceSortedOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) / 24); // 494

// ---------------------------------------------------------------- move tables
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_SS = 11880, N_PERM8 = 40320, N_PERM4 = 24;
const P2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2
const ZERO8 = [0, 0, 0, 0, 0, 0, 0, 0], ZERO12 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const ID8 = [0, 1, 2, 3, 4, 5, 6, 7], ID12 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const twistMove = new Uint16Array(N_TWIST * 18);
for (let t = 0; t < N_TWIST; t++) { const co = coFromTwist(t); for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = twistOf(mulCorners(ID8, co, MOVE[m])[1]); }
const flipMove = new Uint16Array(N_FLIP * 18);
for (let t = 0; t < N_FLIP; t++) { const eo = eoFromFlip(t); for (let m = 0; m < 18; m++) flipMove[t * 18 + m] = flipOf(mulEdges(ID12, eo, MOVE[m])[1]); }
const ssMove = new Uint16Array(N_SS * 18);
for (let s = 0; s < N_SS; s++) { const ep = epFromSliceSorted(s); for (let m = 0; m < 18; m++) ssMove[s * 18 + m] = sliceSortedOf(mulEdges(ep, ZERO12, MOVE[m])[0]); }
const sliceMove = new Uint16Array(N_SLICE * 18);
for (let s = 0; s < N_SLICE; s++) for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = Math.floor(ssMove[s * 24 * 18 + m] / 24);
const cpMove = new Uint16Array(N_PERM8 * 18);
for (let p = 0; p < N_PERM8; p++) { const cp = permFromIndex(p, 8); for (let m = 0; m < 18; m++) cpMove[p * 18 + m] = permIndex(mulCorners(cp, ZERO8, MOVE[m])[0], 8); }
const epMove = new Uint16Array(N_PERM8 * 10);
for (let p = 0; p < N_PERM8; p++) {
  const ep = permFromIndex(p, 8).concat([8, 9, 10, 11]);
  for (let k = 0; k < 10; k++) epMove[p * 10 + k] = permIndex(mulEdges(ep, ZERO12, MOVE[P2[k]])[0], 8);
}
const spMove = new Uint16Array(N_PERM4 * 10);
for (let p = 0; p < N_PERM4; p++) {
  const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permFromIndex(p, 4).map((x) => x + 8));
  for (let k = 0; k < 10; k++) spMove[p * 10 + k] = permIndex(mulEdges(ep, ZERO12, MOVE[P2[k]])[0].slice(8).map((x) => x - 8), 4);
}
const EDGE_PERM = MOVE.map((m) => Int8Array.from(m.ep));
const P2_FACE = P2.map((m) => Math.floor(m / 3));

// ---------------------------------------------------------------- pruning tables
function bfs(sizeA, sizeB, moveA, moveB, nMoves, start) {
  const n = sizeA * sizeB;
  const dist = new Int8Array(n).fill(-1);
  dist[start] = 0;
  let filled = 1;
  for (let depth = 0; filled < n; depth++) {
    let added = 0;
    for (let i = 0; i < n; i++) {
      if (dist[i] !== depth) continue;
      const a = Math.floor(i / sizeB), b = i - a * sizeB;
      for (let m = 0; m < nMoves; m++) {
        const j = moveA[a * nMoves + m] * sizeB + moveB[b * nMoves + m];
        if (dist[j] < 0) { dist[j] = depth + 1; added++; }
      }
    }
    if (added === 0) break;
    filled += added;
  }
  return dist;
}
const TS = bfs(N_TWIST, N_SLICE, twistMove, sliceMove, 18, SLICE_SOLVED);          // twist x slice
const FS = bfs(N_FLIP, N_SLICE, flipMove, sliceMove, 18, SLICE_SOLVED);            // flip x slice
const cpMove2 = new Uint16Array(N_PERM8 * 10);
for (let p = 0; p < N_PERM8; p++) for (let k = 0; k < 10; k++) cpMove2[p * 10 + k] = cpMove[p * 18 + P2[k]];
const CS = bfs(N_PERM8, N_PERM4, cpMove2, spMove, 10, 0);                          // corner perm x slice perm
const ES = bfs(N_PERM8, N_PERM4, epMove, spMove, 10, 0);                           // edge perm x slice perm

// ---------------------------------------------------------------- the big phase-1 table
// Phase-1 distance over (flip, slice, twist), reduced by the 16 symmetries that keep the U-D axis (4 spins about
// it, U-D upside down, left-right mirror): 64430 flip-slice classes x 2187 twists. Exact up to distance 8, found by
// a forward search from the subgroup; everything the search does not reach is at least 9 and is stored as 9
// (one level less than the whole table: it builds several times faster and prunes almost as well).
const SYMS = [];
{
  const mats = [];
  const mul = (a, b) => a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
  const Y = [[0, 0, -1], [0, 1, 0], [1, 0, 0]], X2 = [[1, 0, 0], [0, -1, 0], [0, 0, -1]], MLR = [[-1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let mir = 0; mir < 2; mir++) for (let fl = 0; fl < 2; fl++) for (let y = 0; y < 4; y++) {
    let M = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (let k = 0; k < y; k++) M = mul(Y, M);
    if (fl) M = mul(X2, M);
    if (mir) M = mul(MLR, M);
    mats.push(M);
  }
  for (const M of mats) {
    const apply = (v) => [0, 1, 2].map((i) => M[i][0] * v[0] + M[i][1] * v[1] + M[i][2] * v[2]);
    const fmap = Int32Array.from({ length: 54 }, (_, i) => INDEX.get(key(apply(POS[i]), apply(NRM[i]))));
    const ep = new Int8Array(12), ea = new Int8Array(12);
    for (let i = 0; i < 12; i++) {
      const g = fmap[EF[i][0]];
      const k = EF.findIndex((e) => e[0] === g || e[1] === g);
      ep[i] = k; ea[i] = EF[k][0] === g ? 0 : 1;
    }
    const cpos = new Int8Array(8);
    for (let i = 0; i < 8; i++) { const g = fmap[CF[i][0]]; cpos[i] = CF.findIndex((c) => c.includes(g)); }
    SYMS.push({ M, apply, ep, ea, cpos });
  }
  const same = (a, b) => a.every((row, i) => row.every((x, j) => x === b[i][j]));
  const tr = (a) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => a[j][i]));
  for (const s of SYMS) s.inv = SYMS.findIndex((t) => same(t.M, tr(s.M)));
}
const N_SYM = SYMS.length;
const A_SLICE = SYMS.map((s) => s.ea[8]), A_UD = SYMS.map((s) => s.ea[0]);

// Twist conjugated by each symmetry: TWC[t * 16 + s].
const TWC = new Uint16Array(N_TWIST * N_SYM);
for (let t = 0; t < N_TWIST; t++) {
  const f = faceletsFromCubie({ cp: ID8, co: coFromTwist(t), ep: ID12, eo: ZERO12 });
  for (let s = 0; s < N_SYM; s++) TWC[t * N_SYM + s] = twistOf(cubieFromFacelets(rotateFacelets(f, SYMS[s].apply)).co);
}

// A flip-slice value (slice * 2048 + flip) conjugated by symmetry s.
const COMB_MASK = new Uint16Array(N_SLICE);
for (let c = 0; c < N_SLICE; c++) { const ep = epFromSliceSorted(c * 24); let m = 0; for (let i = 0; i < 12; i++) if (ep[i] >= 8) m |= 1 << i; COMB_MASK[c] = m; }
const MASK_COMB = new Map();
for (let c = 0; c < N_SLICE; c++) MASK_COMB.set(COMB_MASK[c], c);
function conjFlipSlice(fs, s) {
  const sy = SYMS[s];
  const flip = fs & 2047, mask = COMB_MASK[fs >> 11];
  let par = 0, nmask = 0;
  const eo = new Int8Array(12);
  for (let i = 0; i < 11; i++) { eo[i] = (flip >> (10 - i)) & 1; par ^= eo[i]; }
  eo[11] = par;
  const neo = new Int8Array(12);
  for (let i = 0; i < 12; i++) {
    const inSlice = (mask >> i) & 1;
    const j = sy.ep[i];
    neo[j] = eo[i] ^ sy.ea[i] ^ (inSlice ? A_SLICE[s] : A_UD[s]);
    if (inSlice) nmask |= 1 << j;
  }
  let nf = 0;
  for (let i = 0; i < 11; i++) nf = nf * 2 + neo[i];
  return MASK_COMB.get(nmask) * 2048 + nf;
}

const N_FS = N_SLICE * 2048;
const FS_CLASS = new Uint16Array(N_FS).fill(65535);
const FS_SYM = new Uint8Array(N_FS);
const FS_REP = [];
const FS_STAB = []; // per class: the symmetries other than the identity that fix its representative
for (let fs = 0; fs < N_FS; fs++) {
  if (FS_CLASS[fs] !== 65535) continue;
  const c = FS_REP.length;
  FS_REP.push(fs);
  const stab = [];
  for (let s = 0; s < N_SYM; s++) {
    const r = conjFlipSlice(fs, s);
    if (r === fs && s !== 0) stab.push(s);
    if (FS_CLASS[r] === 65535) { FS_CLASS[r] = c; FS_SYM[r] = SYMS[s].inv; }
  }
  FS_STAB.push(stab.length ? stab : null);
}
const N_FSC = FS_REP.length;
const BIG_CAP = 9; // distances up to 8 are exact; every state the forward search does not reach is stored as 9
// Built inside a function so the engine optimizes the hot loop (top-level code runs far slower).
function buildBig() {
  const big = new Uint8Array(N_FSC * N_TWIST).fill(BIG_CAP);
  const rep = Uint32Array.from(FS_REP);
  // Stabilizer symmetries flattened: class c's list is STAB_LIST[STAB_AT[c] .. STAB_AT[c + 1]).
  const stabAt = new Uint32Array(N_FSC + 1), stabList = [];
  for (let c = 0; c < N_FSC; c++) { stabAt[c] = stabList.length; if (FS_STAB[c]) stabList.push(...FS_STAB[c]); }
  stabAt[N_FSC] = stabList.length;
  const stab = Uint8Array.from(stabList);
  let frontier = new Uint32Array(64), size = 0;
  const c0 = FS_CLASS[SLICE_SOLVED * 2048];
  const s0 = c0 * N_TWIST + TWC[FS_SYM[SLICE_SOLVED * 2048]];
  big[s0] = 0; frontier[size++] = s0;
  for (let k = stabAt[c0]; k < stabAt[c0 + 1]; k++) { const j = c0 * N_TWIST + TWC[stab[k]]; if (big[j] === BIG_CAP) { big[j] = 0; frontier[size++] = j; } }
  for (let d = 0; d < BIG_CAP - 1; d++) {
    const keep = d + 1 < BIG_CAP - 1;
    let next = new Uint32Array(keep ? Math.max(64, size * 16) : 0), nsize = 0;
    for (let k = 0; k < size; k++) {
      const idx = frontier[k];
      const c = (idx / N_TWIST) | 0, t = idx - c * N_TWIST;
      const fs = rep[c], flip = fs & 2047, slice = fs >> 11;
      for (let m = 0; m < 18; m++) {
        const nfs = sliceMove[slice * 18 + m] * 2048 + flipMove[flip * 18 + m];
        const nc = FS_CLASS[nfs];
        const ntc = TWC[twistMove[t * 18 + m] * N_SYM + FS_SYM[nfs]];
        const j = nc * N_TWIST + ntc;
        if (big[j] !== BIG_CAP) continue;
        big[j] = d + 1;
        if (keep) {
          if (nsize === next.length) { const b = new Uint32Array(next.length * 2); b.set(next); next = b; }
          next[nsize++] = j;
        }
        for (let q = stabAt[nc], e = stabAt[nc + 1]; q < e; q++) {
          const j2 = nc * N_TWIST + TWC[ntc * N_SYM + stab[q]];
          if (big[j2] !== BIG_CAP) continue;
          big[j2] = d + 1;
          if (keep) {
            if (nsize === next.length) { const b = new Uint32Array(next.length * 2); b.set(next); next = b; }
            next[nsize++] = j2;
          }
        }
      }
    }
    frontier = next; size = nsize;
  }
  return big;
}
const BIG = buildBig();
// The phase-1 distance (exact below 9) of a cube with this twist, flip and slice.
// FSE packs, for a flip-slice value (slice << 11 | flip), its class (bits 8 and up), its symmetry (bits 4-7) and its
// flip-slice distance (bits 0-3): one memory read serves both the cheap flip-slice check and the big table.
const FSE = (() => { const a = new Uint32Array(N_FS); for (let sl = 0; sl < N_SLICE; sl++) for (let f = 0; f < N_FLIP; f++) { const fs = (sl << 11) | f; a[fs] = (FS_CLASS[fs] << 8) | (FS_SYM[fs] << 4) | FS[f * 495 + sl]; } return a; })();
// COARSE holds the same distances at 2 bits a state, a quarter of BIG's size, so most reads stay in cache:
// 1, 2 and 3 stand for 7, 8 and 9 (at least 9), and 0 for 6 or less, the few states whose exact value BIG gives.
const COARSE = (() => {
  const n = BIG.length, c = new Uint8Array((n + 3) >> 2), code = Uint8Array.from({ length: 256 }, (_, d) => (d > 6 && d <= 9 ? d - 6 : 0));
  const whole = n >> 2;
  for (let k = 0, i = 0; k < whole; k++, i += 4) c[k] = code[BIG[i]] | (code[BIG[i + 1]] << 2) | (code[BIG[i + 2]] << 4) | (code[BIG[i + 3]] << 6);
  for (let i = whole << 2; i < n; i++) c[i >> 2] |= code[BIG[i]] << ((i & 3) << 1);
  return c;
})();
const bigAt = (i) => { const code = (COARSE[i >> 2] >>> ((i & 3) << 1)) & 3; return code === 0 ? BIG[i] : code + 6; };
const p1dist = (t, f, sl) => { const e = FSE[(sl << 11) | f]; return bigAt((e >>> 8) * N_TWIST + TWC[(t << 4) | ((e >>> 4) & 15)]); };

// ---------------------------------------------------------------- the corner table
// Distance to solved of the corners alone (permutation x twist), the whole cube's distance being at least that: the
// permutations are reduced by the same 16 symmetries to 2768 classes, 2768 x 2187 entries, every distance exact.
function conjCorners(cp, s) {
  const a = permFromIndex(cp, 8), pos = SYMS[s].cpos, b = new Array(8);
  for (let i = 0; i < 8; i++) b[pos[i]] = pos[a[i]];
  return permIndex(b, 8);
}
const CP_CLASS = new Uint16Array(N_PERM8).fill(65535);
const CP_SYM = new Uint8Array(N_PERM8);
const CP_REP = [], CP_STAB = [];
for (let cp = 0; cp < N_PERM8; cp++) {
  if (CP_CLASS[cp] !== 65535) continue;
  const c = CP_REP.length;
  CP_REP.push(cp);
  const stab = [];
  for (let s = 0; s < N_SYM; s++) {
    const r = conjCorners(cp, s);
    if (r === cp && s !== 0) stab.push(s);
    if (CP_CLASS[r] === 65535) { CP_CLASS[r] = c; CP_SYM[r] = SYMS[s].inv; }
  }
  CP_STAB.push(stab);
}
const N_CPC = CP_REP.length;
// Breadth-first from solved. Early levels expand the frontier; once few states are left unreached, each one instead
// looks for a neighbour on the level just finished, which takes far fewer steps than expanding a large frontier.
function buildCorners() {
  const n = N_CPC * N_TWIST;
  const t = new Uint8Array(n).fill(255);
  const rep = Uint16Array.from(CP_REP);
  const stabAt = new Uint32Array(N_CPC + 1), stabList = [];
  for (let c = 0; c < N_CPC; c++) { stabAt[c] = stabList.length; stabList.push(...CP_STAB[c]); }
  stabAt[N_CPC] = stabList.length;
  const stab = Uint8Array.from(stabList);
  let frontier = new Uint32Array(64), size = 0;
  const c0 = CP_CLASS[0];
  const s0 = c0 * N_TWIST + TWC[CP_SYM[0]];
  t[s0] = 0; frontier[size++] = s0;
  for (let q = stabAt[c0]; q < stabAt[c0 + 1]; q++) { const j = c0 * N_TWIST + TWC[stab[q]]; if (t[j] === 255) { t[j] = 0; frontier[size++] = j; } }
  let reached = size;
  for (let d = 0; reached < n; d++) {
    if ((n - reached) < size * 2) {
      // Backward: every state still unreached that has a neighbour at distance d is at d + 1.
      let added = 0;
      for (let j = 0; j < n; j++) {
        if (t[j] !== 255) continue;
        const c = (j / N_TWIST) | 0, tw = j - c * N_TWIST, cp = rep[c];
        for (let m = 0; m < 18; m++) {
          const ncp = cpMove[cp * 18 + m];
          if (t[CP_CLASS[ncp] * N_TWIST + TWC[twistMove[tw * 18 + m] * N_SYM + CP_SYM[ncp]]] === d) { t[j] = d + 1; added++; break; }
        }
      }
      if (added === 0) break;
      reached += added; size = added;
      continue;
    }
    let next = new Uint32Array(Math.max(64, size * 8)), nsize = 0;
    for (let k = 0; k < size; k++) {
      const idx = frontier[k], c = (idx / N_TWIST) | 0, tw = idx - c * N_TWIST, cp = rep[c];
      for (let m = 0; m < 18; m++) {
        const ncp = cpMove[cp * 18 + m];
        const nc = CP_CLASS[ncp], ntc = TWC[twistMove[tw * 18 + m] * N_SYM + CP_SYM[ncp]];
        const j = nc * N_TWIST + ntc;
        if (t[j] !== 255) continue;
        t[j] = d + 1;
        if (nsize === next.length) { const b = new Uint32Array(next.length * 2); b.set(next); next = b; }
        next[nsize++] = j;
        for (let q = stabAt[nc], e = stabAt[nc + 1]; q < e; q++) {
          const j2 = nc * N_TWIST + TWC[ntc * N_SYM + stab[q]];
          if (t[j2] !== 255) continue;
          t[j2] = d + 1;
          if (nsize === next.length) { const b = new Uint32Array(next.length * 2); b.set(next); next = b; }
          next[nsize++] = j2;
        }
      }
    }
    frontier = next; size = nsize; reached += nsize;
  }
  return t;
}
const CORNERS_DIST = buildCorners();
// The largest distance in the two small phase-1 tables used as cheap pre-checks.
const SMALL_MAX = (() => { let m = 0; for (const t of [TS, FS]) for (let i = 0; i < t.length; i++) if (t[i] > m) m = t[i]; return m; })();
const CP_KEY = (() => { const a = new Uint32Array(N_PERM8); for (let cp = 0; cp < N_PERM8; cp++) a[cp] = (CP_CLASS[cp] * N_TWIST) << 4 | CP_SYM[cp]; return a; })();
const cdist = (cp, t) => { const k = CP_KEY[cp]; return CORNERS_DIST[(k >>> 4) + TWC[(t << 4) | (k & 15)]]; };

// ---------------------------------------------------------------- search
let nodes = 0, budget = 0, maxLen = 0, bestLen = 0, bestPath = null, bestVariant = -1;
let variant = -1, v0 = null, curD1 = 0, p2nodes = 0;
const path = new Int32Array(64);

function phase2(cp, ep, sp, depth, togo, lastFace) {
  if (togo === 0) return cp === 0 && ep === 0 && sp === 0;
  for (let k = 0; k < 10; k++) {
    const f = P2_FACE[k];
    if (f === lastFace || f === lastFace - 3) continue;
    const ncp = cpMove2[cp * 10 + k], nep = epMove[ep * 10 + k], nsp = spMove[sp * 10 + k];
    const a = CS[ncp * 24 + nsp], b = ES[nep * 24 + nsp];
    if (a >= togo || b >= togo) continue;
    nodes++; p2nodes++;
    path[depth] = P2[k];
    if (phase2(ncp, nep, nsp, depth + 1, togo - 1, f)) return true;
  }
  return false;
}

// A phase-1 path of length d1 reached the subgroup <U, D, R2, F2, L2, B2>: finish it in phase 2.
function startPhase2(d1, ss, lastFace) {
  let cp = v0.cp;
  for (let i = 0; i < d1; i++) cp = cpMove[cp * 18 + path[i]];
  const sp = ss % 24;
  const hc = CS[cp * 24 + sp];
  if (d1 + hc > maxLen) return;
  let e = v0.ep;
  for (let i = 0; i < d1; i++) { const pm = EDGE_PERM[path[i]]; const ne = new Array(12); for (let j = 0; j < 12; j++) ne[j] = e[pm[j]]; e = ne; }
  const ep = permIndex(e, 8);
  const h = Math.max(hc, ES[ep * 24 + sp]);
  for (let d2 = h; d1 + d2 <= maxLen; d2++) {
    if (phase2(cp, ep, sp, d1, d2, lastFace)) {
      bestLen = d1 + d2;
      bestPath = Array.from(path.subarray(0, bestLen));
      bestVariant = variant;
      maxLen = bestLen - 1;
      if (bestLen <= FULL_MARKS) budget = 0; // no shorter answer can score more: stop and leave the nodes to the next cubes
      return;
    }
    if (nodes > budget) return;
  }
}

// Phase 1 for the variant's own axis. (a1t, a1f, a1s) and (a2t, a2f, a2s) are the same cube's phase-1 coordinates
// seen along the other two axes: each one's phase-1 distance is also a lower bound on the moves the whole solution
// still needs, so they prune against the total length bound.
// ud, cd, xd, yd are upper bounds on this node's own-axis, corner and other-axis distances. One move changes a
// distance by at most one, so when the parent's bound plus one is already within the limit, no child can be pruned
// by that table and its lookup (a likely cache miss) is skipped: the search visits exactly the same nodes.
function phase1(tw, fl, ss, cp, a1t, a1f, a1s, a2t, a2f, a2s, depth, togo, lastFace, ud, cd, xd, yd) {
  const rest = maxLen - depth - 1;
  const left = togo - 1;
  const uc = ud < BIG_CAP ? ud + 1 : BIG_CAP, xc = xd < BIG_CAP ? xd + 1 : BIG_CAP, yc = yd < BIG_CAP ? yd + 1 : BIG_CAP;
  const cc = cd + 1;
  const needU = uc > left, needUS = left < SMALL_MAX && (uc === BIG_CAP || uc > left);
  const needC = cc > rest;
  const needX = xc > rest, needXS = rest < SMALL_MAX && (xc === BIG_CAP || xc > rest);
  const needY = yc > rest, needYS = rest < SMALL_MAX && (yc === BIG_CAP || yc > rest);
  for (let f = 0; f < 6; f++) {
    if (f === lastFace || f === lastFace - 3) continue;
    for (let p = 0; p < 3; p++) {
      const m = f * 3 + p;
      const nt = twistMove[tw * 18 + m], nf = flipMove[fl * 18 + m], nss = ssMove[ss * 18 + m];
      const sl = (nss / 24) | 0;
      let nud = uc;
      if (left === 0) {
        if (nt !== 0 || nf !== 0 || sl !== SLICE_SOLVED) continue;
        nud = 0;
      } else {
        if (needUS || needU) {
          const e = FSE[(sl << 11) | nf];
          if (needUS && ((e & 15) > left || TS[nt * 495 + sl] > left)) continue;
          if (needU) { nud = bigAt((e >>> 8) * N_TWIST + TWC[(nt << 4) | ((e >>> 4) & 15)]); if (nud > left) continue; }
        }
      }
      const ncp = cpMove[cp * 18 + m];
      let ncd = cc;
      if (needC) { ncd = cdist(ncp, nt); if (ncd > rest) continue; }
      const m1 = AXIS1[m], m2 = AXIS2[m];
      const bt = twistMove[a1t * 18 + m1], bf = flipMove[a1f * 18 + m1], bs = sliceMove[a1s * 18 + m1];
      let nxd = xc;
      if (needXS || needX) {
        const e = FSE[(bs << 11) | bf];
        if (needXS && ((e & 15) > rest || TS[bt * 495 + bs] > rest)) continue;
        if (needX) { nxd = bigAt((e >>> 8) * N_TWIST + TWC[(bt << 4) | ((e >>> 4) & 15)]); if (nxd > rest) continue; }
      }
      const ct = twistMove[a2t * 18 + m2], cf = flipMove[a2f * 18 + m2], cs = sliceMove[a2s * 18 + m2];
      let nyd = yc;
      if (needYS || needY) {
        const e = FSE[(cs << 11) | cf];
        if (needYS && ((e & 15) > rest || TS[ct * 495 + cs] > rest)) continue;
        if (needY) { nyd = bigAt((e >>> 8) * N_TWIST + TWC[(ct << 4) | ((e >>> 4) & 15)]); if (nyd > rest) continue; }
      }
      nodes++;
      path[depth] = m;
      if (left === 0) {
        // The last phase-1 move must leave the subgroup's moves (a quarter turn of R, F, L or B), else a shorter phase 1 had it.
        if (p !== 1 && f !== 0 && f !== 3) startPhase2(depth + 1, nss, f);
      } else if (phase1(nt, nf, nss, ncp, bt, bf, bs, ct, cf, cs, depth + 1, left, f, nud, ncd, nxd, nyd)) return true;
      if (nodes > budget || curD1 > maxLen) return true;
    }
  }
  return false;
}

// The six searched versions of a cube: rotation r (0, 1, 2 spins about the URF-DBL axis), optionally inverted.
const ROTS = [(v) => v, spin, (v) => spin(spin(v))];
const INV_ROTS = [(v) => v, (v) => spin(spin(v)), spin];
const FACE_BACK = ROTS.map((_, r) => [0, 1, 2, 3, 4, 5].map((f) => faceOfNormal(INV_ROTS[r](NORMAL[f]))));
// A move of a cube, as the same move seen on that cube spun once (AXIS1) or twice (AXIS2).
const axisMoves = (r) => Int32Array.from({ length: 18 }, (_, m) => faceOfNormal(ROTS[r](NORMAL[Math.floor(m / 3)])) * 3 + (m % 3));
const AXIS1 = axisMoves(1), AXIS2 = axisMoves(2);

function faceletsFromCubie(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CF[i][(n + c.co[i]) % 3]] = CORNERS[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EF[i][(n + c.eo[i]) % 2]] = EDGES[c.ep[i]][n];
  return out.join('');
}

function prepare(facelets) {
  const out = [];
  for (let r = 0; r < 3; r++) {
    const c0 = cubieFromFacelets(rotateFacelets(facelets, ROTS[r]));
    for (const inv of [false, true]) {
      const c = inv ? inverseCubie(c0) : c0;
      const f = faceletsFromCubie(c);
      const a1 = cubieFromFacelets(rotateFacelets(f, ROTS[1])), a2 = cubieFromFacelets(rotateFacelets(f, ROTS[2]));
      out.push({
        r, inv, tw: twistOf(c.co), fl: flipOf(c.eo), ss: sliceSortedOf(c.ep), cp: permIndex(c.cp, 8), ep: c.ep.slice(),
        a1t: twistOf(a1.co), a1f: flipOf(a1.eo), a1s: Math.floor(sliceSortedOf(a1.ep) / 24),
        a2t: twistOf(a2.co), a2f: flipOf(a2.eo), a2s: Math.floor(sliceSortedOf(a2.ep) / 24),
      });
    }
  }
  return out;
}

function toOriginal(v, moves) {
  let out = moves.map((m) => FACE_BACK[v.r][Math.floor(m / 3)] * 3 + (m % 3));
  if (v.inv) out = out.reverse().map((m) => m - (m % 3) + (2 - (m % 3)));
  return out;
}

function solvesIt(facelets, moves) {
  let s = facelets;
  for (const m of moves) for (let k = 0; k <= m % 3; k++) s = applyPerm(s, TURN[Math.floor(m / 3)]);
  return s === SOLVED;
}

// One two-phase search over the six versions, for solutions of at most `cap` moves, stopping after `nodeBudget` nodes.
function search(facelets, vs, cap, nodeBudget) {
  nodes = 0; p2nodes = 0; budget = nodeBudget; maxLen = cap; bestLen = 99; bestPath = null; bestVariant = -1;
  let found = null;
  for (let d1 = 0; d1 <= maxLen && nodes <= budget; d1++) {
    for (let i = 0; i < vs.length && d1 <= maxLen && nodes <= budget; i++) {
      variant = i; v0 = vs[i]; curD1 = d1;
      const h = p1dist(v0.tw, v0.fl, (v0.ss / 24) | 0);
      if (h > d1) continue;
      const before = bestVariant === -1 ? null : bestPath;
      if (d1 === 0) startPhase2(0, v0.ss, -1);
      else phase1(v0.tw, v0.fl, v0.ss, v0.cp, v0.a1t, v0.a1f, v0.a1s, v0.a2t, v0.a2f, v0.a2s, 0, d1, -1, h, cdist(v0.cp, v0.tw), p1dist(v0.a1t, v0.a1f, v0.a1s), p1dist(v0.a2t, v0.a2f, v0.a2s));
      if (bestPath !== null && bestPath !== before) {
        const cand = toOriginal(vs[bestVariant], bestPath);
        if (solvesIt(facelets, cand) && (found === null || cand.length < found.length)) found = cand;
      }
    }
  }
  return found;
}

// One search whose length bound starts loose and tightens with every solution it finds, so a first answer comes at
// once and the rest of the budget goes to shorter ones.
function solve(facelets, nodeBudget) {
  if (facelets === SOLVED) return [];
  return search(facelets, prepare(facelets), 30, nodeBudget);
}

// ---------------------------------------------------------------- self test (node main.ts --selftest)
if (process.argv.includes('--selftest')) {
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) >>> 0; return seed % n; };
  const TF = bfs(N_TWIST, N_FLIP, twistMove, flipMove, 18, 0); // twist x flip, for this check alone
  let bad = 0, sumBig = 0, sumSmall = 0;
  for (let k = 0; k < 200000; k++) {
    const t = rnd(N_TWIST), f = rnd(N_FLIP), sl = rnd(N_SLICE);
    const d = p1dist(t, f, sl);
    const small = Math.min(BIG_CAP, Math.max(TS[t * 495 + sl], FS[f * 495 + sl], TF[t * 2048 + f]));
    if (small > d) bad++;
    for (let m = 0; m < 18; m++) if (Math.abs(p1dist(twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[sl * 18 + m]) - d) > 1) bad++;
    sumBig += d; sumSmall += small;
  }
  let cbad = 0;
  for (let k = 0; k < 20000; k++) {
    let cp = 0, t = 0; const len = 1 + rnd(14);
    for (let i = 0; i < len; i++) { const m = rnd(18); cp = cpMove[cp * 18 + m]; t = twistMove[t * 18 + m]; }
    const d = cdist(cp, t);
    if (d > len) cbad++;
    for (let m = 0; m < 18; m++) if (Math.abs(cdist(cpMove[cp * 18 + m], twistMove[t * 18 + m]) - d) > 1) cbad++;
  }
  const chist = new Array(13).fill(0); for (let i = 0; i < CORNERS_DIST.length; i++) chist[Math.min(12, CORNERS_DIST[i])]++;
  console.log({ cornerClasses: N_CPC, cbad, chist });
  const hist = new Array(BIG_CAP + 1).fill(0); for (let i = 0; i < BIG.length; i++) hist[BIG[i]]++;
  console.log({ classes: N_FSC, bad, meanBig: sumBig / 200000, meanSmall: sumSmall / 200000, hist });
  process.exit(0);
}

// ---------------------------------------------------------------- main
const ids = readdirSync(INPUT).filter((d) => /^i\d+$/.test(d)).sort();
// Each cube gets an equal share of the nodes not yet spent, so what a cube leaves unused goes to the ones after it.
let spent = 0;
for (let k = 0; k < ids.length; k++) {
  const id = ids[k];
  let text = '';
  nodes = 0;
  try {
    const s = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim();
    const share = Math.max(1_000_000, Math.floor((TOTAL_BUDGET - spent) / (ids.length - k)));
    const moves = cubieFromFacelets(s) ? solve(s, share) : null;
    if (moves) text = moves.map((m) => FACES[Math.floor(m / 3)] + ['', '2', "'"][m % 3]).join(' ');
  } catch (e) {
    text = '';
  }
  spent += nodes;
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), text + '\n');
}
