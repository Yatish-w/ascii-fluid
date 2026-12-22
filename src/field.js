/**
 * FluidField: Jos Stam's "Stable Fluids" on an N x M grid.
 *
 * Pure math, no DOM, so it can run (and be tested) anywhere.
 * The grid has a one-cell border on every side, so arrays are (N+2) x (M+2).
 *
 *   u, v   velocity (x, y)
 *   d      density (what gets drawn)
 *
 * Reference: J. Stam, "Real-Time Fluid Dynamics for Games", GDC 2003.
 */
export class FluidField {
  /**
   * @param {number} n  columns
   * @param {number} m  rows
   * @param {object} [opts]
   * @param {number} [opts.iterations=14]   Gauss-Seidel iterations in the pressure solve
   * @param {number} [opts.dissipation=0.986] density kept per step (1 = never fades)
   * @param {number} [opts.drag=0.995]      velocity kept per step
   * @param {number} [opts.aspect=1]        cell height / width, so splats look round
   */
  constructor(n, m, opts = {}) {
    this.iterations = opts.iterations ?? 14;
    this.dissipation = opts.dissipation ?? 0.986;
    this.drag = opts.drag ?? 0.995;
    this.aspect = opts.aspect ?? 1;
    this.resize(n, m);
  }

  resize(n, m) {
    this.N = Math.max(1, n | 0);
    this.M = Math.max(1, m | 0);
    this.size = (this.N + 2) * (this.M + 2);
    const a = () => new Float32Array(this.size);
    this.u = a(); this.v = a(); this.u0 = a(); this.v0 = a(); this.d = a(); this.d0 = a();
  }

  IX(i, j) { return i + (this.N + 2) * j; }

  /** Boundaries: b=1 mirrors x-velocity on the side walls, b=2 mirrors y-velocity on top/bottom. */
  bnd(b, x) {
    const { N, M } = this, W = N + 2;
    for (let i = 1; i <= N; i++) {
      x[i] = b === 2 ? -x[i + W] : x[i + W];
      x[i + W * (M + 1)] = b === 2 ? -x[i + W * M] : x[i + W * M];
    }
    for (let j = 1; j <= M; j++) {
      x[W * j] = b === 1 ? -x[1 + W * j] : x[1 + W * j];
      x[N + 1 + W * j] = b === 1 ? -x[N + W * j] : x[N + W * j];
    }
    x[0] = 0.5 * (x[1] + x[W]);
    x[W * (M + 1)] = 0.5 * (x[1 + W * (M + 1)] + x[W * M]);
    x[N + 1] = 0.5 * (x[N] + x[N + 1 + W]);
    x[N + 1 + W * (M + 1)] = 0.5 * (x[N + W * (M + 1)] + x[N + 1 + W * M]);
  }

  /** Semi-Lagrangian advection: trace each cell back along the velocity and sample there. */
  advect(b, dst, src, uu, vv, dt) {
    const { N, M } = this, W = N + 2, dx = dt * N, dy = dt * M;
    for (let j = 1; j <= M; j++) for (let i = 1; i <= N; i++) {
      const k = i + W * j;
      let x = i - dx * uu[k], y = j - dy * vv[k];
      x = x < 0.5 ? 0.5 : x > N + 0.5 ? N + 0.5 : x;
      y = y < 0.5 ? 0.5 : y > M + 0.5 ? M + 0.5 : y;
      const i0 = x | 0, j0 = y | 0, s1 = x - i0, t1 = y - j0, s0 = 1 - s1, t0 = 1 - t1;
      const a = i0 + W * j0;
      dst[k] = s0 * (t0 * src[a] + t1 * src[a + W]) + s1 * (t0 * src[a + 1] + t1 * src[a + 1 + W]);
    }
    this.bnd(b, dst);
  }

  /** Make the velocity field divergence-free (Helmholtz-Hodge projection). */
  project(uu, vv, p, div) {
    const { N, M } = this, W = N + 2, h = 1 / Math.max(N, M);
    for (let j = 1; j <= M; j++) for (let i = 1; i <= N; i++) {
      const k = i + W * j;
      div[k] = -0.5 * h * (uu[k + 1] - uu[k - 1] + vv[k + W] - vv[k - W]);
      p[k] = 0;
    }
    this.bnd(0, div); this.bnd(0, p);
    for (let it = 0; it < this.iterations; it++) {
      for (let j = 1; j <= M; j++) for (let i = 1; i <= N; i++) {
        const k = i + W * j;
        p[k] = (div[k] + p[k - 1] + p[k + 1] + p[k - W] + p[k + W]) / 4;
      }
      this.bnd(0, p);
    }
    for (let j = 1; j <= M; j++) for (let i = 1; i <= N; i++) {
      const k = i + W * j;
      uu[k] -= 0.5 * (p[k + 1] - p[k - 1]) / h;
      vv[k] -= 0.5 * (p[k + W] - p[k - W]) / h;
    }
    this.bnd(1, uu); this.bnd(2, vv);
  }

  /** Advance one step. */
  step(dt = 0.9) {
    const { u, v, u0, v0, d, d0 } = this;
    this.project(u, v, u0, v0);
    u0.set(u); v0.set(v);
    this.advect(1, u, u0, u0, v0, dt);
    this.advect(2, v, v0, u0, v0, dt);
    this.project(u, v, u0, v0);
    d0.set(d);
    this.advect(0, d, d0, u, v, dt);
    const { dissipation: kd, drag: kv } = this;
    for (let k = 0; k < this.size; k++) { d[k] *= kd; u[k] *= kv; v[k] *= kv; }
  }

  /**
   * Add density and force around a point, with a Gaussian falloff.
   * (ci, cj) are in cell units, (0,0) = top-left corner of the grid.
   */
  splat(ci, cj, fx, fy, amount, radius) {
    const { N, M, u, v, d, aspect } = this, W = N + 2;
    ci += 1; cj += 1;
    const r2 = radius * radius * 0.5;
    const j1 = Math.max(1, (cj - radius) | 0), j2 = Math.min(M, (cj + radius) | 0);
    const i1 = Math.max(1, (ci - radius) | 0), i2 = Math.min(N, (ci + radius) | 0);
    for (let j = j1; j <= j2; j++) for (let i = i1; i <= i2; i++) {
      const dx = i - ci, dy = (j - cj) * aspect, w = Math.exp(-(dx * dx + dy * dy) / r2);
      const k = i + W * j;
      d[k] += amount * w; u[k] += fx * w; v[k] += fy * w;
    }
  }

  /** Push the whole field vertically (used for scroll). */
  nudge(fy) { const v = this.v; for (let k = 0; k < this.size; k++) v[k] += fy; }

  /** Total density inside the grid (handy for tests and debugging). */
  mass() {
    const { N, M, d } = this, W = N + 2; let s = 0;
    for (let j = 1; j <= M; j++) for (let i = 1; i <= N; i++) s += d[i + W * j];
    return s;
  }

  /** Largest absolute divergence inside the grid. */
  maxDivergence() {
    const { N, M, u, v } = this, W = N + 2; let mx = 0;
    for (let j = 1; j <= M; j++) for (let i = 1; i <= N; i++) {
      const k = i + W * j;
      const dv = Math.abs((u[k + 1] - u[k - 1]) * 0.5 + (v[k + W] - v[k - W]) * 0.5);
      if (dv > mx) mx = dv;
    }
    return mx;
  }
}
