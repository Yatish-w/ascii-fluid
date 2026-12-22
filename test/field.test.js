import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FluidField } from '../src/field.js';

// small deterministic PRNG so tests never flake
const rng = (s) => () => ((s = Math.imul(s ^ (s >>> 15), 1 | s) + 0x6d2b79f5) >>> 0) / 4294967296;

function centroidX(f) {
  const { N, M, d } = f, W = N + 2; let sx = 0, s = 0;
  for (let j = 1; j <= M; j++) for (let i = 1; i <= N; i++) { sx += i * d[i + W * j]; s += d[i + W * j]; }
  return sx / s;
}

test('allocates (N+2) x (M+2) arrays and resizes', () => {
  const f = new FluidField(10, 6);
  assert.equal(f.d.length, 12 * 8);
  f.resize(20, 4);
  assert.equal(f.u.length, 22 * 6);
});

// RMS divergence away from the walls (Stam's simple wall handling leaves some at the edges)
function interiorRms(f, margin = 4) {
  const { N, M, u, v } = f, W = N + 2; let s = 0, n = 0;
  for (let j = 1 + margin; j <= M - margin; j++) for (let i = 1 + margin; i <= N - margin; i++) {
    const k = i + W * j, d = (u[k + 1] - u[k - 1]) * 0.5 + (v[k + W] - v[k - W]) * 0.5;
    s += d * d; n++;
  }
  return Math.sqrt(s / n);
}

// a purely divergent field: the gradient of phi = sin(ax) sin(ay)
function divergentField(iterations) {
  const f = new FluidField(48, 48, { iterations }), W = 50, a = Math.PI * 2 / 48;
  for (let j = 0; j < 50; j++) for (let i = 0; i < 50; i++) {
    f.u[i + W * j] = 1e-3 * Math.cos(a * i) * Math.sin(a * j);
    f.v[i + W * j] = 1e-3 * Math.sin(a * i) * Math.cos(a * j);
  }
  f.bnd(1, f.u); f.bnd(2, f.v);
  return f;
}

test('projection removes divergence, and more iterations remove more', () => {
  const kept = [14, 60, 200].map((it) => {
    const f = divergentField(it), before = interiorRms(f);
    f.project(f.u, f.v, f.u0, f.v0);
    return interiorRms(f) / before;
  });
  assert.ok(kept[0] < 1 && kept[1] < kept[0] && kept[2] < kept[1], `kept ${kept.map((k) => k.toFixed(3))}`);
  assert.ok(kept[2] < 0.15, `200 iterations should leave < 15% in the interior, left ${(kept[2] * 100).toFixed(1)}%`);
});

test('a still fluid with no dissipation keeps its mass', () => {
  const f = new FluidField(32, 32, { dissipation: 1, drag: 1 });
  f.splat(16, 16, 0, 0, 2, 4);
  const m0 = f.mass();
  for (let k = 0; k < 50; k++) f.step(0.9);
  assert.ok(Math.abs(f.mass() - m0) / m0 < 1e-4, `mass ${m0} -> ${f.mass()}`);
});

test('dissipation fades density by the configured factor per step', () => {
  const f = new FluidField(24, 24, { dissipation: 0.9, drag: 1 });
  f.splat(12, 12, 0, 0, 1, 3);
  const m0 = f.mass();
  f.step(0.9);
  assert.ok(Math.abs(f.mass() / m0 - 0.9) < 1e-3);
});

test('density is carried in the direction of the flow', () => {
  const f = new FluidField(64, 16, { dissipation: 1, drag: 1 });
  f.splat(16, 8, 0, 0, 3, 3);
  const x0 = centroidX(f);
  for (let k = 0; k < f.size; k++) f.u[k] = 0.002; // steady wind to the right
  for (let k = 0; k < 10; k++) { f.d0.set(f.d); f.advect(0, f.d, f.d0, f.u, f.v, 0.9); }
  // back-tracing moves density dt * N * u cells per step
  const expected = 10 * 0.9 * 64 * 0.002;
  const moved = centroidX(f) - x0;
  assert.ok(Math.abs(moved - expected) < 0.15, `moved ${moved.toFixed(3)} cells, expected ${expected.toFixed(3)}`);
});

test('splat is centred and respects the grid edges', () => {
  const f = new FluidField(20, 20);
  f.splat(0, 0, 0, 0, 1, 3);       // corner: must not throw or write out of range
  f.splat(100, 100, 0, 0, 1, 3);   // far outside: adds nothing
  assert.ok(f.mass() > 0);
  const g = new FluidField(21, 21);
  g.splat(10, 10, 0, 0, 1, 3);
  const W = 23, c = g.d[11 + W * 11];
  assert.ok(c >= g.d[10 + W * 11] && c >= g.d[12 + W * 11], 'peak at the centre');
});

test('stays finite under large forces', () => {
  const f = new FluidField(40, 30);
  const r = rng(3);
  for (let s = 0; s < 200; s++) {
    f.splat(r() * 40, r() * 30, (r() - 0.5) * 0.05, (r() - 0.5) * 0.05, 3, 4);
    f.step(0.9);
  }
  for (const arr of [f.u, f.v, f.d]) for (const x of arr) assert.ok(Number.isFinite(x));
});
