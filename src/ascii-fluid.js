import { FluidField } from './field.js';

/** Colour presets: t in [0, 1] (density) → [r, g, b]. */
export const palettes = {
  ember: (t) => [200 + 55 * t, 120 + 100 * t, 50 + 110 * t * t],
  ice:   (t) => [90 + 150 * t * t, 170 + 80 * t, 255],
  moss:  (t) => [80 + 120 * t * t, 190 + 65 * t, 110 + 80 * t],
  mono:  (t) => [150 + 105 * t, 150 + 105 * t, 150 + 105 * t],
};

const DEFAULTS = {
  ramp: ' .·:-=+*≈#%@',       // light → dense
  cell: 10,                   // character cell width in CSS px
  aspect: 1.6,                // cell height / width
  font: '"JetBrains Mono", "SFMono-Regular", Consolas, monospace',
  palette: 'ember',           // preset name or (t) => [r, g, b]
  threshold: 0.045,           // densities below this are not drawn
  gain: 3.2,                  // ramp steps per unit of density
  colorMax: 3.2,              // density at which the palette reaches its brightest
  opacity: 0.42,              // density → alpha scale
  emitters: 3,                // ambient sources that keep it moving with no input
  emitterStrength: 0.55,
  pointer: true,              // the cursor / finger stirs the fluid
  pointerForce: 0.00016,
  scroll: false,              // page scroll pushes the field
  iterations: 14,
  dissipation: 0.986,
  drag: 0.995,
  dt: 0.9,
  maxDpr: 2,
  fit: 'parent',              // 'parent' | 'window' | 'none'
  pauseWhenHidden: true,      // stop when off-screen or in a background tab
  reducedMotion: 'static',    // 'static' (draw one settled frame) | 'ignore'
};

const LEVELS = 96; // pre-computed colour/char steps

export class AsciiFluid {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {Partial<typeof DEFAULTS>} [options]
   */
  constructor(canvas, options = {}) {
    if (!canvas || !canvas.getContext) throw new TypeError('AsciiFluid: pass a <canvas> element');
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.o = { ...DEFAULTS, ...options };
    this.field = new FluidField(1, 1, this.o);
    this.t = 0;
    this.running = false;
    this.visible = true;
    this._raf = 0;
    this._pointer = { x: -1, y: -1, px: -1, py: -1 };
    this._scrollV = 0;
    this._lastScroll = typeof scrollY === 'number' ? scrollY : 0;
    this._listeners = [];
    this.reduced = this.o.reducedMotion === 'static' &&
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

    this._buildStyles();
    this.resize();
    this._bind();
    this._frame = this._frame.bind(this);

    const start = () => (this.reduced ? this.renderStatic() : this._resume());
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { this.resize(); start(); });
    else start();
  }

  /* ---------- public API ---------- */

  start() { this._userStopped = false; return this._resume(); }
  stop() { this._userStopped = true; return this._pause(); }
  toggle() { return this.running ? this.stop() : this.start(); }

  /** Change options live. Changing cell/aspect/font re-allocates the grid. */
  set(options = {}) {
    const regrid = ['cell', 'aspect', 'font', 'iterations'].some((k) => k in options && options[k] !== this.o[k]);
    Object.assign(this.o, options);
    Object.assign(this.field, { dissipation: this.o.dissipation, drag: this.o.drag, iterations: this.o.iterations, aspect: this.o.aspect });
    if (['palette', 'ramp', 'gain', 'colorMax', 'opacity', 'threshold'].some((k) => k in options)) this._buildStyles();
    if (regrid) this.resize();
    return this;
  }

  /** Stir at a point in canvas CSS pixels. */
  splat(x, y, fx = 0, fy = 0, amount = 1, radius = 3.5) {
    this.field.splat(x / this.cw, y / this.ch, fx, fy, amount, radius);
    return this;
  }

  /** Simulate n steps without drawing (warm-up, or a settled still frame). */
  advance(n = 1) { for (let k = 0; k < n; k++) this._simulate(); return this; }

  /** Draw a settled frame once and stop (used for prefers-reduced-motion). */
  renderStatic(steps = 240) { this.advance(steps); this._draw(); return this; }

  resize() {
    const o = this.o, c = this.canvas;
    let w, h;
    if (o.fit === 'window') { w = innerWidth; h = innerHeight; }
    else if (o.fit === 'parent' && c.parentElement) { const r = c.parentElement.getBoundingClientRect(); w = r.width; h = r.height; }
    else { w = c.clientWidth || c.width; h = c.clientHeight || c.height; }
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    this.dpr = Math.min(globalThis.devicePixelRatio || 1, o.maxDpr);
    this.w = w; this.h = h;
    c.width = Math.round(w * this.dpr); c.height = Math.round(h * this.dpr);
    if (o.fit !== 'none') { c.style.width = w + 'px'; c.style.height = h + 'px'; }
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.cw = o.cell; this.ch = o.cell * o.aspect;
    this.field.resize(Math.ceil(w / this.cw), Math.ceil(h / this.ch));
    this.ctx.font = `${this.ch * 0.78}px ${o.font}`;
    this.ctx.textBaseline = 'top';
    if (this.reduced) this.renderStatic();
    return this;
  }

  destroy() {
    this._pause();
    for (const [target, type, fn] of this._listeners) target.removeEventListener(type, fn);
    this._listeners = [];
    if (this._ro) this._ro.disconnect();
    if (this._io) this._io.disconnect();
  }

  /* ---------- internals ---------- */

  _resume() { if (!this.running) { this.running = true; this._raf = requestAnimationFrame(this._frame); } return this; }
  _pause() { this.running = false; cancelAnimationFrame(this._raf); return this; }

  _on(target, type, fn, opts) { target.addEventListener(type, fn, opts); this._listeners.push([target, type, fn]); }

  _bind() {
    const o = this.o;
    if (o.pointer) {
      this._on(window, 'pointermove', (e) => {
        const r = this.canvas.getBoundingClientRect();
        this._pointer.x = e.clientX - r.left; this._pointer.y = e.clientY - r.top;
      }, { passive: true });
    }
    if (o.scroll) {
      this._on(window, 'scroll', () => { this._scrollV += scrollY - this._lastScroll; this._lastScroll = scrollY; }, { passive: true });
    }
    if (o.fit === 'window') this._on(window, 'resize', () => this.resize());
    else if (o.fit === 'parent' && typeof ResizeObserver === 'function' && this.canvas.parentElement) {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(this.canvas.parentElement);
    }
    if (o.pauseWhenHidden) {
      const sync = () => {
        const want = this.visible && !document.hidden && !this.reduced;
        if (want && !this.running && !this._userStopped) this._resume();
        if (!want && this.running) this._pause();
      };
      this._on(document, 'visibilitychange', sync);
      if (typeof IntersectionObserver === 'function') {
        this._io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; sync(); });
        this._io.observe(this.canvas);
      }
    }
  }

  _buildStyles() {
    const o = this.o, pal = typeof o.palette === 'function' ? o.palette : (palettes[o.palette] || palettes.ember);
    const ramp = [...o.ramp], last = ramp.length - 1, th = o.threshold;
    // the density at which char, colour and alpha have all saturated
    const vmax = Math.max(last / o.gain, o.colorMax, 1 / o.opacity);
    this._chars = new Array(LEVELS); this._styles = new Array(LEVELS);
    for (let q = 0; q < LEVELS; q++) {
      const val = th + (q / (LEVELS - 1)) * (vmax - th);
      const [r, g, b] = pal(Math.min(1, val / o.colorMax));
      this._chars[q] = ramp[Math.min(last, (val * o.gain) | 0) || 1];
      this._styles[q] = `rgba(${r | 0},${g | 0},${b | 0},${Math.min(1, val * o.opacity).toFixed(3)})`;
    }
    this._qScale = (LEVELS - 1) / (vmax - th);
  }

  _simulate() {
    const o = this.o, f = this.field, w = this.w, h = this.h, p = this._pointer;
    this.t += 1 / 60;
    for (let k = 0; k < o.emitters; k++) {
      const a = this.t * (0.18 + k * 0.07) + k * 2.1;
      const ex = w * (0.5 + 0.38 * Math.sin(a * 1.3 + k)), ey = h * (0.5 + 0.34 * Math.sin(a * 0.9 + k * 1.7));
      this.splat(ex, ey, Math.cos(a * 2.2) * 0.0009, Math.sin(a * 1.6) * 0.0009, o.emitterStrength, 3.2);
    }
    if (p.x >= 0 && p.px >= 0) {
      const dx = p.x - p.px, dy = p.y - p.py, sp = Math.hypot(dx, dy);
      if (sp > 0.5 && p.x >= -40 && p.y >= -40 && p.x <= w + 40 && p.y <= h + 40)
        this.splat(p.x, p.y, dx * o.pointerForce, dy * o.pointerForce, Math.min(2.4, 0.4 + sp * 0.05), 3.6);
    }
    p.px = p.x; p.py = p.y;
    if (Math.abs(this._scrollV) > 1) { f.nudge(-this._scrollV * 0.0000025); this._scrollV *= 0.6; }
    f.step(o.dt);
  }

  _draw() {
    const { ctx, field: f, cw, ch, _chars: chars, _styles: styles, _qScale: qs } = this;
    const { N, M, d } = f, W = N + 2, th = this.o.threshold, top = LEVELS - 1;
    ctx.clearRect(0, 0, this.w, this.h);
    let lastStyle = '';
    for (let j = 1; j <= M; j++) {
      const y = (j - 1) * ch, row = W * j;
      for (let i = 1; i <= N; i++) {
        const val = d[row + i];
        if (val < th) continue;
        let q = ((val - th) * qs) | 0; if (q > top) q = top;
        const s = styles[q];
        if (s !== lastStyle) { ctx.fillStyle = s; lastStyle = s; }
        ctx.fillText(chars[q], (i - 1) * cw, y);
      }
    }
  }

  _frame() {
    if (!this.running) return;
    this._simulate();
    this._draw();
    this._raf = requestAnimationFrame(this._frame);
  }
}

export { FluidField };
export default AsciiFluid;
