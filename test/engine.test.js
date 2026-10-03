// Engine tests.  Run: node test/engine.test.js
const B = require('../src/engine.js');
const assert = require('assert');

function bitDiff(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) { let x = a[i] ^ b[i]; while (x) { d += x & 1; x >>= 1; } }
  return d;
}
function time(label, fn) { const t = process.hrtime.bigint(); const r = fn(); console.log('  ' + label.padEnd(40), (Number(process.hrtime.bigint() - t) / 1e6).toFixed(1), 'ms'); return r; }
const eq = (a, b, msg) => assert.deepStrictEqual(Buffer.from(a), Buffer.from(b), msg);

// 1. every format round-trips, pixels pack/unpack, and the scramble avalanches
for (const [w, h] of B.SIZES) for (const d of Object.keys(B.DEPTHS)) {
  const F = B.format(w, h, d);
  const a = F.random();
  const img = F.forward(a);
  eq(F.inverse(img), a, F.id + ' inverse(forward(a))');
  eq(F.forward(F.inverse(img)), img, F.id + ' forward(inverse(i))');
  const vals = F.unpack(img);
  for (const v of vals) assert(v < F.vcount, F.id + ' pixel value in range');
  eq(F.pack(vals), img, F.id + ' pack(unpack(i))');
  assert.strictEqual(img[0] & ~F.topMask, 0, F.id + ' top padding bits stay zero');
  if (F.n >= 64) {
    const frac = bitDiff(F.forward(F.zero()), F.forward(B.add(F, F.zero(), 1))) / F.n;
    assert(frac > 0.3 && frac < 0.7, F.id + ' avalanche ' + frac);
  }
}
console.log('round trips: all', B.SIZES.length * 4, 'formats');

// 2. small archives are exact permutations, checked exhaustively
for (const id of ['2x2-bw', '3x3-bw', '4x4-bw', '2x2-g4']) {
  const F = B.parseFormatId(id);
  const N = F.total, seen = new Uint8Array(N);
  for (let c = 0; c < N; c++) {
    const v = F.permNum(c);
    assert(v >= 0 && v < N && !seen[v], id + ' permutation');
    seen[v] = 1;
    if (c < 4096) {
      assert.strictEqual(F.invNum(v), c, id + ' invNum');
      assert.strictEqual(B.toNumber(F.forward(B.fromNumber(F, c))), v, id + ' bytes path matches number path');
      eq(F.pack(F.unpackNum(v)), B.fromNumber(F, v), id + ' unpackNum matches unpack');
    }
  }
  console.log('exhaustive permutation:', id, N.toLocaleString(), 'shelves');
}

// 3. arithmetic wraps around each archive
{
  const F = B.parseFormatId('3x3-bw');                      // 512 shelves, 9 bits, padded
  assert.strictEqual(B.toNumber(B.add(F, B.fromNumber(F, 511), 1)), 0);
  assert.strictEqual(B.toNumber(B.add(F, F.zero(), -1)), 511);
  assert.strictEqual(B.toNumber(B.add(F, B.fromNumber(F, 500), 20)), 8);
  const G = B.format(640, 416, 'c12');
  const max = new Uint8Array(G.nb).fill(255);
  eq(B.add(G, max, 1), G.zero());
  eq(B.add(G, G.zero(), -64), B.add(G, max, -63));
  const a = G.random(), { q, r } = B.divmod(a, 640);
  eq(B.mulAdd(G, q, 640, r), a, 'divmod/mulAdd');
  assert.throws(() => B.fromHex(F, '200'), RangeError);       // 512 is past the last shelf of 3x3 bw
  assert.strictEqual(B.toNumber(B.fromHex(F, '1ff')), 511);
  assert.strictEqual(B.toDecimal(B.fromNumber(F, 42)), '42');
  console.log('arithmetic: ok');
}

// 4. paths are permutations of the pixels
for (const [w, h] of [[640, 416], [20, 13], [16, 16], [3, 3], [2, 2], [7, 5]]) for (const name of Object.keys(B.PATHS)) {
  const p = B.PATHS[name](w, h), seen = new Uint8Array(w * h);
  for (const i of p) { assert(i < w * h && !seen[i], name + ' ' + w + 'x' + h); seen[i] = 1; }
  assert.strictEqual(p.length, w * h);
  if (name === 'curve') for (let i = 1; i < p.length; i++) {      // curve moves one step at a time
    const dx = Math.abs(p[i] % w - p[i - 1] % w), dy = Math.abs(Math.floor(p[i] / w) - Math.floor(p[i - 1] / w));
    assert(dx + dy === 1 || (w % 2 && h % 2 && dx + dy === 2), 'curve continuity ' + w + 'x' + h);
  }
}
console.log('paths: ok');

// 5. merge passes sort
{
  const F = B.format(640, 416, 'c12');
  const { rank } = B.ranks(F, 'hue');
  let src = Uint16Array.from(F.unpack(F.forward(F.random())), v => rank[v]), dst = new Uint16Array(src.length);
  let passes = 0;
  time('whole-picture sort, 19 passes', () => { for (let w = 1; w < src.length; w *= 2) { B.mergePass(src, dst, w, src.length); [src, dst] = [dst, src]; passes++; } });
  for (let i = 1; i < src.length; i++) assert(src[i - 1] <= src[i], 'sorted');
  assert.strictEqual(passes, 19);
}

// 6. timing of the big format
{
  const F = B.format(640, 416, 'c12');
  const a = F.random();
  const img = time('640x416 forward', () => F.forward(a));
  time('640x416 inverse', () => F.inverse(img));
  const vals = time('640x416 unpack', () => F.unpack(img));
  time('640x416 measure', () => B.measure(F, vals));
  const rgba = new Uint8ClampedArray(F.P * 4).fill(128);
  time('640x416 quantize with dithering', () => F.quantize(rgba, true));
}
console.log('\nall tests passed');

// 7. spot-check a 32-bit archive (too large to check exhaustively)
{
  const F = B.parseFormatId('2x2-c8');
  for (let i = 0; i < 20000; i++) {
    const c = Math.floor(Math.random() * F.total);
    const v = F.permNum(c);
    assert.strictEqual(F.invNum(v), c);
    assert.strictEqual(B.toNumber(F.forward(B.fromNumber(F, c))), v);
  }
  console.log('2x2-c8 spot check: ok');
}
