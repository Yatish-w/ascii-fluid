// Solver cost per step at common screen sizes (10 px cells, 1.6 aspect).
// Run: npm run bench
import { FluidField } from '../src/field.js';

const screens = [
  ['phone 390x844', 390, 844],
  ['laptop 1440x900', 1440, 900],
  ['desktop 1920x1080', 1920, 1080],
  ['4K 3840x2160', 3840, 2160],
];

console.log('screen               grid        ms/step   max steps/s');
for (const [name, w, h] of screens) {
  const n = Math.ceil(w / 10), m = Math.ceil(h / 16);
  const f = new FluidField(n, m);
  for (let k = 0; k < 30; k++) { f.splat(n / 2, m / 2, 0.001, 0.001, 1, 3); f.step(0.9); } // warm-up (JIT)
  const steps = 200, t0 = performance.now();
  for (let k = 0; k < steps; k++) { f.splat((k * 7) % n, (k * 3) % m, 0.001, -0.001, 1, 3); f.step(0.9); }
  const ms = (performance.now() - t0) / steps;
  console.log(`${name.padEnd(20)} ${`${n}x${m}`.padEnd(11)} ${ms.toFixed(2).padStart(7)}   ${Math.floor(1000 / ms).toString().padStart(6)}`);
}
