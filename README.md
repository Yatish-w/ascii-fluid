# ascii-fluid

[![test](https://github.com/Yatish-w/ascii-fluid/actions/workflows/test.yml/badge.svg)](https://github.com/Yatish-w/ascii-fluid/actions/workflows/test.yml) [![release](https://img.shields.io/github/v/tag/Yatish-w/ascii-fluid?label=version&color=f2b45a)](https://github.com/Yatish-w/ascii-fluid/tags) ![license](https://img.shields.io/badge/license-MIT-f2b45a)

**A real-time fluid simulation, drawn in text.** Zero dependencies, one `<canvas>`, about 5 KB gzipped.

![ascii-fluid demo: glowing characters swirling like smoke as a cursor stirs them](docs/demo.gif)

**[Live demo →](https://yatish-w.github.io/ascii-fluid/)** Move your cursor to stir it, or click for a burst.

It runs Jos Stam's *Stable Fluids* on a grid of character cells and draws each cell's density as a character from a ramp (` .·:-=+*≈#%@`), coloured by a palette. Use it as a living background for a portfolio, a landing page or a title card.

## Install

Straight from GitHub with npm (no registry account needed):

```bash
npm i github:Yatish-w/ascii-fluid#v0.1.0
```

Or skip the install and import it from the jsDelivr CDN:

```html
<script type="module">
  import { AsciiFluid } from 'https://cdn.jsdelivr.net/gh/Yatish-w/ascii-fluid@v0.1.0/src/ascii-fluid.js';
</script>
```

## Quick start

```html
<div style="position: fixed; inset: 0;">
  <canvas id="bg"></canvas>
</div>

<script type="module">
  import { AsciiFluid } from 'ascii-fluid';

  const fluid = new AsciiFluid(document.getElementById('bg'), {
    palette: 'ember',      // 'ember' | 'ice' | 'moss' | 'mono' | (t) => [r, g, b]
    ramp: ' .·:-=+*≈#%@',  // light → dense
    cell: 10,              // character width in px
  });
</script>
```

By default the canvas fills its parent and follows it when the parent resizes.

## Options

| Option | Default | What it does |
|---|---|---|
| `palette` | `'ember'` | A preset name, or a function `(t) => [r, g, b]` for density `t` in 0–1 |
| `ramp` | `' .·:-=+*≈#%@'` | Characters from lightest to densest. Try `' ░▒▓█'` or `' 01'` |
| `cell` | `10` | Character cell width in CSS px. Bigger cells = fewer cells = faster |
| `aspect` | `1.6` | Cell height ÷ width (monospace glyphs are taller than wide) |
| `font` | JetBrains Mono, fallbacks | Any monospace font stack |
| `fit` | `'parent'` | `'parent'`, `'window'`, or `'none'` (you size the canvas) |
| `pointer` | `true` | The cursor or a finger stirs the fluid |
| `pointerForce` | `0.00016` | How hard the pointer pushes |
| `scroll` | `false` | Page scrolling pushes the whole field |
| `emitters` | `3` | Ambient sources that keep it moving with no input (`0` to turn off) |
| `emitterStrength` | `0.55` | How much density each emitter adds |
| `dissipation` | `0.986` | Density kept per step (lower = fades faster) |
| `drag` | `0.995` | Velocity kept per step (lower = calmer) |
| `iterations` | `14` | Pressure-solver iterations: more is more accurate, but slower |
| `threshold` | `0.045` | Densities below this aren't drawn |
| `gain`, `colorMax`, `opacity` | `3.2`, `3.2`, `0.42` | How density maps to character, colour and alpha |
| `maxDpr` | `2` | Caps the device pixel ratio |
| `pauseWhenHidden` | `true` | Stops when the canvas is off-screen or the tab is hidden |
| `reducedMotion` | `'static'` | With `prefers-reduced-motion`, draws one settled frame and doesn't animate |

## API

```js
fluid.set({ palette: 'ice', cell: 12 });   // change options live
fluid.splat(x, y, fx, fy, amount, radius); // stir at a point (canvas px)
fluid.stop(); fluid.start(); fluid.toggle();
fluid.advance(120);                        // simulate without drawing
fluid.renderStatic();                      // draw one settled frame
fluid.resize();
fluid.destroy();                           // remove listeners and observers
```

The solver is exported on its own, with no DOM, if you want to draw it some other way:

```js
import { FluidField } from 'ascii-fluid/field';
const f = new FluidField(128, 72);
f.splat(64, 36, 0.001, 0, 2, 4);
f.step();
f.d; // Float32Array of densities, (N+2) x (M+2) with a 1-cell border
```

## How it works

Each frame does three things:

1. **Add sources.** The pointer and the ambient emitters "splat" density and force into nearby cells with a Gaussian falloff.
2. **Step the fluid** (Stam, *Real-Time Fluid Dynamics for Games*, 2003):
   - **Project:** make the velocity field divergence-free, so the fluid neither piles up nor leaves holes. This solves a Poisson equation for pressure with Gauss-Seidel iterations, then subtracts the pressure gradient.
   - **Advect:** move velocity and density along the flow. Each cell traces *backwards* along the velocity and samples what was there. That is why it stays stable at any time step.
   - **Fade:** density and velocity decay a little every step.
3. **Draw.** Each cell's density picks a character and a colour. Colours and characters are pre-computed into a 96-step lookup table, so drawing a cell is one array lookup instead of building a colour string.

**Tradeoff:** the default 14 solver iterations leave some divergence, especially near the walls (Stam's simple boundary handling). It looks right and keeps the frame cheap. Raise `iterations` if you need more accurate motion.

## Performance

Solver cost per step with 10 px cells (`npm run bench`, Node 24, on a laptop):

| Screen | Grid | ms / step |
|---|---|---|
| Phone 390×844 | 39×53 | 0.7 |
| Laptop 1440×900 | 144×57 | 2.8 |
| Desktop 1920×1080 | 192×68 | 3.6 |
| 4K 3840×2160 | 384×135 | 13.6 |

- **Drawing:** the colour lookup table halved draw time at 1440×900, from 3.7 ms to 1.9 ms per frame (measured in Edge).
- **Frame rate:** the demo holds 60 fps at 1440×900.
- **4K:** use `cell: 14` or larger.
- **Idle cost:** nothing runs while the canvas is off-screen or the tab is hidden.

## Tests

```bash
npm test
```

The tests check the physics, not just that the code runs:
- projection removes divergence, and more iterations remove more;
- a still fluid with no dissipation keeps its mass;
- dissipation fades density by the configured factor;
- advection moves density exactly `dt · N · u` cells per step;
- large forces never produce NaN or infinity.

## Credits

- Jos Stam, ["Stable Fluids"](https://www.dgp.toronto.edu/public_user/stam/reality/Research/pdf/ns.pdf) (SIGGRAPH 1999) and ["Real-Time Fluid Dynamics for Games"](https://www.dgp.toronto.edu/public_user/stam/reality/Research/pdf/GDC03.pdf) (GDC 2003).
- Built by [Yatish Wutla](https://yatish-w.github.io), originally as the background of my portfolio.

## License

MIT
