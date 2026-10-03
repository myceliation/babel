/*
 * Pinacotheca of Babel — archive engine
 *
 * A format is a picture size and a color depth. Every picture in a format is a
 * string of n bits (pixels × bits per pixel), and so is every call number.
 * The archive for a format is a fixed, reversible scramble P between the two:
 * picture = P(call number), call number = P⁻¹(picture). Nothing is stored.
 *
 * Large formats (n > 64 bits) use a four-round Feistel network over the two
 * byte halves of the string: each round XORs one half with an sfc32 keystream
 * seeded by a 128-bit digest of the other half. Small formats (n ≤ 64) use an
 * eight-round Feistel network over two halves of at most 32 bits each.
 * Feistel networks are invertible whatever the round function, so search is
 * exact, and each format is salted with its own size and depth.
 *
 * KEY defines this archive. Changing it moves every picture to a different
 * shelf, so it must never change after publication.
 */
(function (root) {
  'use strict';

  const KEY = 0x6d796365;                                   // "myce" — fixed forever

  const DEPTHS = {
    c12: { id: 'c12', bits: 12, levels: [16, 16, 16], shifts: [8, 4, 0], name: '4,096 colors' },
    c8:  { id: 'c8',  bits: 8,  levels: [8, 8, 4],    shifts: [5, 2, 0], name: '256 colors' },
    g4:  { id: 'g4',  bits: 4,  gray: 16, name: '16 grays' },
    bw:  { id: 'bw',  bits: 1,  gray: 2,  name: 'Black and white' },
  };
  const SIZES = [[640, 416], [320, 208], [160, 104], [80, 52], [40, 26], [20, 13], [16, 16], [8, 8], [4, 4], [3, 3], [2, 2]];

  // ---- hashing ----------------------------------------------------------------
  function h32(x, s) {
    x = Math.imul(x ^ s, 0x9e3779b1); x ^= x >>> 16;
    x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13;
    x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16;
    return x >>> 0;
  }

  // 128-bit digest of b[off, off+len), salted.
  function digest(b, off, len, salt) {
    let h1 = 1779033703 ^ salt, h2 = 3144134277 ^ salt, h3 = 1013904242 ^ salt, h4 = 2773480762 ^ salt;
    const end = off + len, end4 = off + (len - (len & 3));
    let i = off;
    const mix = k => {
      h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
      h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
      h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
      h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    };
    for (; i < end4; i += 4) mix(b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24));
    if (i < end) { let k = 0; for (let s = 0; i < end; i++, s += 8) k |= b[i] << s; mix(k ^ 0x5bd1e995); }
    mix(len);
    for (let r = 0; r < 3; r++) {
      h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
      h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
      h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
      h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
      h1 ^= (h2 ^ h3 ^ h4); h2 ^= h1; h3 ^= h1; h4 ^= h1;
    }
    return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
  }

  // XOR an sfc32 keystream seeded by seed into b[off, off+len).
  function xorStream(b, off, len, seed) {
    let a = seed[0], c = seed[1], d = seed[2], e = seed[3] | 1;
    const next = () => {
      const t = (a + c | 0) + e | 0; e = e + 1 | 0;
      a = c ^ (c >>> 9); c = d + (d << 3) | 0; d = (d << 21 | d >>> 11); d = d + t | 0;
      return t;
    };
    for (let i = 0; i < 12; i++) next();
    const end = off + len, end4 = off + (len - (len & 3));
    let i = off;
    for (; i < end4; i += 4) { const t = next(); b[i] ^= t; b[i + 1] ^= t >>> 8; b[i + 2] ^= t >>> 16; b[i + 3] ^= t >>> 24; }
    if (i < end) { let t = next(); for (; i < end; i++, t >>>= 8) b[i] ^= t; }
  }

  // ---- formats ----------------------------------------------------------------
  const cache = new Map();
  function format(w, h, depthId) {
    const id = w + 'x' + h + '-' + depthId;
    if (cache.has(id)) return cache.get(id);
    const F = makeFormat(w, h, DEPTHS[depthId]);
    cache.set(id, F);
    return F;
  }
  function parseFormatId(id) {
    const m = /^(\d+)x(\d+)-(c12|c8|g4|bw)$/.exec(String(id || ''));
    if (!m) return null;
    const w = +m[1], h = +m[2];
    if (!SIZES.some(s => s[0] === w && s[1] === h)) return null;
    return format(w, h, m[3]);
  }

  function makeFormat(w, h, D) {
    const P = w * h, bpp = D.bits, n = P * bpp, nb = Math.ceil(n / 8), pad = nb * 8 - n;
    const topMask = 0xff >> pad, vcount = 1 << bpp, vmask = vcount - 1;
    const small = n <= 64;
    const salt0 = h32(h32(h32(KEY, w), h), bpp + 0x100);
    const salts = [];
    for (let r = 0; r < 8; r++) salts.push(h32(salt0, r + 1));

    // palette
    const rgb = new Uint8Array(vcount * 3), pal32 = new Uint32Array(vcount);
    const luma = new Float32Array(vcount), hue = new Float32Array(vcount), sat = new Float32Array(vcount);
    for (let v = 0; v < vcount; v++) {
      let r, g, b;
      if (D.gray) { r = g = b = Math.round(v * 255 / (D.gray - 1)); }
      else {
        const q = D.shifts.map((s, i) => (v >> s) & (D.levels[i] - 1));
        [r, g, b] = q.map((x, i) => Math.round(x * 255 / (D.levels[i] - 1)));
      }
      rgb[v * 3] = r; rgb[v * 3 + 1] = g; rgb[v * 3 + 2] = b;
      pal32[v] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
      luma[v] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), c = mx - mn;
      sat[v] = mx === 0 ? 0 : c / mx;
      let hh = 0;
      if (c > 0) {
        if (mx === r) hh = ((g - b) / c) % 6; else if (mx === g) hh = (b - r) / c + 2; else hh = (r - g) / c + 4;
        hh *= 60; if (hh < 0) hh += 360;
      }
      hue[v] = hh;
    }

    // ---- scramble: large ----
    const k = nb >> 1;
    function largeRound(b, r) {
      const s = salts[r];
      if (r % 2 === 0) { xorStream(b, 0, k, digest(b, k, nb - k, s)); b[0] &= topMask; }
      else xorStream(b, k, nb - k, digest(b, 0, k, s));
    }

    // ---- scramble: small (halves as Numbers) ----
    const aBits = n >>> 1, bBits = n - aBits;                      // L: aBits (high), R: bBits (low)
    const mA = aBits >= 32 ? 0xffffffff : 2 ** aBits - 1, mB = bBits >= 32 ? 0xffffffff : 2 ** bBits - 1;
    const pB = 2 ** bBits;
    function halvesFwd(L, R) {
      for (let r = 0; r < 8; r++) {
        if (r % 2 === 0) L = (L ^ (h32(R, salts[r]) & mA)) >>> 0;
        else R = (R ^ (h32(L, salts[r]) & mB)) >>> 0;
      }
      return [L, R];
    }
    function halvesInv(L, R) {
      for (let r = 7; r >= 0; r--) {
        if (r % 2 === 0) L = (L ^ (h32(R, salts[r]) & mA)) >>> 0;
        else R = (R ^ (h32(L, salts[r]) & mB)) >>> 0;
      }
      return [L, R];
    }
    function bytesToBig(b) { let x = 0n; for (let i = 0; i < b.length; i++) x = (x << 8n) | BigInt(b[i]); return x; }
    function bigToBytes(x) { const out = new Uint8Array(nb); for (let i = nb - 1; i >= 0; i--) { out[i] = Number(x & 255n); x >>= 8n; } return out; }
    function smallApply(bytes, fn) {
      const x = bytesToBig(bytes), bb = BigInt(bBits);
      const [L, R] = fn(Number(x >> bb), Number(x & ((1n << bb) - 1n)));
      return bigToBytes((BigInt(L) << bb) | BigInt(R));
    }

    const F = {
      id: w + 'x' + h + '-' + D.id, w, h, P, bpp, n, nb, pad, topMask, vcount, vmask, depth: D, small,
      rgb, pal32, luma, hue, sat,
      digits: Math.floor(n * Math.LOG10E * Math.LN2) + 1,          // digits of the largest call number
      log10Total: n * Math.LOG10E * Math.LN2,
      total: n <= 53 ? 2 ** n : Infinity,
      totalBig: n <= 4096 ? 1n << BigInt(n) : null,

      forward(addr) {
        if (small) return smallApply(addr, halvesFwd);
        const b = new Uint8Array(addr);
        for (let r = 0; r < 4; r++) largeRound(b, r);
        return b;
      },
      inverse(img) {
        if (small) return smallApply(img, halvesInv);
        const b = new Uint8Array(img);
        for (let r = 3; r >= 0; r--) largeRound(b, r);
        return b;
      },
      // Number versions for n ≤ 32 (whole-archive views).
      permNum(c) { const [L, R] = halvesFwd(Math.floor(c / pB), c % pB); return L * pB + R; },
      invNum(v) { const [L, R] = halvesInv(Math.floor(v / pB), v % pB); return L * pB + R; },

      unpack(bytes) {
        const vals = new Uint16Array(P);
        if (bpp === 12 && pad === 0 && (P & 1) === 0) {
          for (let i = 0, p = 0; p < P; i += 3, p += 2) {
            const b1 = bytes[i + 1];
            vals[p] = (bytes[i] << 4) | (b1 >> 4); vals[p + 1] = ((b1 & 15) << 8) | bytes[i + 2];
          }
          return vals;
        }
        if (bpp === 8 && pad === 0) { vals.set(bytes); return vals; }
        let acc = bytes[0] & topMask, accBits = 8 - pad, i = 1;
        for (let p = 0; p < P; p++) {
          while (accBits < bpp) { acc = (acc << 8) | bytes[i++]; accBits += 8; }
          accBits -= bpp;
          vals[p] = (acc >>> accBits) & vmask;
          acc &= (1 << accBits) - 1;
        }
        return vals;
      },
      pack(vals) {
        const out = new Uint8Array(nb);
        let acc = 0, accBits = pad, o = 0;
        for (let p = 0; p < P; p++) {
          acc = (acc << bpp) | (vals[p] & vmask); accBits += bpp;
          while (accBits >= 8) { accBits -= 8; out[o++] = (acc >>> accBits) & 255; }
          acc &= (1 << accBits) - 1;
        }
        return out;
      },
      // Pixel values of picture number v (n ≤ 32).
      unpackNum(v) {
        const vals = new Uint16Array(P);
        for (let p = P - 1; p >= 0; p--) { vals[p] = v % vcount; v = Math.floor(v / vcount); }
        return vals;
      },
      packNum(vals) { let v = 0; for (let p = 0; p < P; p++) v = v * vcount + vals[p]; return v; },

      toRGBA(vals, out) {
        out = out || new Uint8ClampedArray(P * 4);
        const o32 = new Uint32Array(out.buffer, out.byteOffset, P);
        for (let p = 0; p < P; p++) o32[p] = pal32[vals[p]];
        return out;
      },

      // RGBA at w × h -> pixel values, optional Floyd–Steinberg dithering.
      quantize(rgba, dither) {
        const vals = new Uint16Array(P);
        const gray = !!D.gray, ch = gray ? 1 : 3;
        const buf = new Float32Array(P * ch);
        for (let p = 0, o = 0; p < P; p++, o += 4) {
          if (gray) buf[p] = 0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2];
          else { buf[p * 3] = rgba[o]; buf[p * 3 + 1] = rgba[o + 1]; buf[p * 3 + 2] = rgba[o + 2]; }
        }
        const lev = gray ? [D.gray] : D.levels;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const p = y * w + x;
          let v = 0;
          for (let c = 0; c < ch; c++) {
            const L = lev[c] - 1, old = buf[p * ch + c];
            const q = Math.max(0, Math.min(L, Math.round(old * L / 255)));
            v = gray ? q : (v | (q << D.shifts[c]));
            if (!dither) continue;
            const err = old - q * 255 / L;
            if (x + 1 < w) buf[(p + 1) * ch + c] += err * 7 / 16;
            if (y + 1 < h) {
              if (x > 0) buf[(p + w - 1) * ch + c] += err * 3 / 16;
              buf[(p + w) * ch + c] += err * 5 / 16;
              if (x + 1 < w) buf[(p + w + 1) * ch + c] += err / 16;
            }
          }
          vals[p] = v;
        }
        return vals;
      },

      random() {
        const out = new Uint8Array(nb);
        const c = root.crypto || (typeof require === 'function' ? require('crypto').webcrypto : null);
        for (let i = 0; i < nb; i += 65536) c.getRandomValues(out.subarray(i, Math.min(nb, i + 65536)));
        out[0] &= topMask;
        return out;
      },
      zero() { return new Uint8Array(nb); },
    };
    return F;
  }

  // ---- big integers as big-endian byte arrays (mod 2^n of the format) ------------
  function add(F, a, delta) {                        // |delta| < 2^31, wraps around the archive
    const out = new Uint8Array(a);
    let carry = delta;
    for (let i = out.length - 1; i >= 0 && carry !== 0; i--) {
      const s = out[i] + carry;
      out[i] = ((s % 256) + 256) % 256;
      carry = Math.floor(s / 256);
    }
    if (out.length) out[0] &= F.topMask;
    return out;
  }
  function divmod(a, d) {                            // d < 2^23
    const q = new Uint8Array(a.length);
    let r = 0;
    for (let i = 0; i < a.length; i++) { const cur = r * 256 + a[i]; q[i] = Math.floor(cur / d); r = cur % d; }
    return { q, r };
  }
  function mulAdd(F, a, m, c) {                       // a*m + c, m and c < 2^23
    const out = new Uint8Array(a.length);
    let carry = c;
    for (let i = a.length - 1; i >= 0; i--) { const s = a[i] * m + carry; out[i] = s % 256; carry = Math.floor(s / 256); }
    out[0] &= F.topMask;
    return out;
  }
  function compare(a, b) { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; }
  function significantBytes(a) { let i = 0; while (i < a.length && a[i] === 0) i++; return a.length - i; }
  function toNumber(a) { let x = 0; for (let i = 0; i < a.length; i++) x = x * 256 + a[i]; return x; }
  function fromNumber(F, x) { const out = new Uint8Array(F.nb); for (let i = F.nb - 1; i >= 0; i--) { out[i] = x % 256; x = Math.floor(x / 256); } return out; }

  const HEX = '0123456789abcdef';
  function toShortHex(a) {
    let i = 0; while (i < a.length - 1 && a[i] === 0) i++;
    const parts = []; for (; i < a.length; i++) parts.push(HEX[a[i] >> 4] + HEX[a[i] & 15]);
    return parts.join('').replace(/^0(?=.)/, '');
  }
  function fromHex(F, hex) {                          // throws RangeError past the last shelf
    hex = String(hex).replace(/^0x/i, '').replace(/^0+(?=.)/, '');
    if (!/^[0-9a-f]+$/i.test(hex)) throw new RangeError('Not a hex number.');
    if (hex.length > F.nb * 2) throw new RangeError('Past the last shelf.');
    const out = new Uint8Array(F.nb);
    for (let i = hex.length, j = F.nb - 1; i > 0; i -= 2, j--) out[j] = parseInt(hex.slice(Math.max(0, i - 2), i), 16);
    if (out[0] & ~F.topMask) throw new RangeError('Past the last shelf.');
    return out;
  }
  function toDecimal(a, maxBytes) {
    if (significantBytes(a) > (maxBytes || 2048)) return null;
    if (significantBytes(a) <= 6) return String(toNumber(a));
    return BigInt('0x' + toShortHex(a)).toString(10);
  }

  // ---- paths: orders in which to lay a sequence over the picture ------------------
  function pathRows(w, h) { const p = new Uint32Array(w * h); for (let i = 0; i < p.length; i++) p[i] = i; return p; }
  function pathColumns(w, h) { const p = new Uint32Array(w * h); let i = 0; for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) p[i++] = y * w + x; return p; }
  function pathSpiral(w, h) {                          // starts at the center, winds outward
    const p = new Uint32Array(w * h);
    let i = 0, top = 0, left = 0, bottom = h - 1, right = w - 1;
    while (top <= bottom && left <= right) {
      for (let x = left; x <= right; x++) p[i++] = top * w + x;
      for (let y = top + 1; y <= bottom; y++) p[i++] = y * w + right;
      if (top < bottom) for (let x = right - 1; x >= left; x--) p[i++] = bottom * w + x;
      if (left < right) for (let y = bottom - 1; y > top; y--) p[i++] = y * w + left;
      top++; left++; bottom--; right--;
    }
    return p.reverse();
  }
  // Generalized Hilbert curve for any rectangle (after Jakub Červený's gilbert2d).
  function pathCurve(w, h) {
    const p = new Uint32Array(w * h);
    let i = 0;
    const sgn = v => (v > 0) - (v < 0);
    function gen(x, y, ax, ay, bx, by) {
      const W = Math.abs(ax + ay), H = Math.abs(bx + by);
      const dax = sgn(ax), day = sgn(ay), dbx = sgn(bx), dby = sgn(by);
      if (H === 1) { for (let j = 0; j < W; j++) { p[i++] = y * w + x; x += dax; y += day; } return; }
      if (W === 1) { for (let j = 0; j < H; j++) { p[i++] = y * w + x; x += dbx; y += dby; } return; }
      let ax2 = Math.floor(ax / 2), ay2 = Math.floor(ay / 2), bx2 = Math.floor(bx / 2), by2 = Math.floor(by / 2);
      const W2 = Math.abs(ax2 + ay2), H2 = Math.abs(bx2 + by2);
      if (2 * W > 3 * H) {
        if ((W2 % 2) && W > 2) { ax2 += dax; ay2 += day; }
        gen(x, y, ax2, ay2, bx, by);
        gen(x + ax2, y + ay2, ax - ax2, ay - ay2, bx, by);
      } else {
        if ((H2 % 2) && H > 2) { bx2 += dbx; by2 += dby; }
        gen(x, y, bx2, by2, ax2, ay2);
        gen(x + bx2, y + by2, ax, ay, bx - bx2, by - by2);
        gen(x + (ax - dax) + (bx2 - dbx), y + (ay - day) + (by2 - dby), -bx2, -by2, -(ax - ax2), -(ay - ay2));
      }
    }
    if (w >= h) gen(0, 0, w, 0, 0, h); else gen(0, 0, 0, w, h, 0);
    return p;
  }
  const PATHS = { rows: pathRows, columns: pathColumns, spiral: pathSpiral, curve: pathCurve };

  // ---- sorting ------------------------------------------------------------------
  // Rank of each pixel value under a sort key (ties broken by value).
  function ranks(F, key) {
    const idx = Array.from({ length: F.vcount }, (_, v) => v);
    const k = v => key === 'lightness' ? F.luma[v]
      : key === 'hue' ? (F.sat[v] < 0.12 ? 1000 + F.luma[v] : F.hue[v] * 2 + F.luma[v] / 255)
      : v;
    idx.sort((a, b) => (k(a) - k(b)) || (a - b));
    const rank = new Uint16Array(F.vcount), inv = new Uint16Array(F.vcount);
    idx.forEach((v, r) => { rank[v] = r; inv[r] = v; });
    return { rank, inv };
  }
  // One bottom-up merge pass: runs of `width` become runs of 2·width, inside segments of segLen.
  function mergePass(src, dst, width, segLen) {
    const N = src.length;
    for (let s = 0; s < N; s += segLen) {
      const end = Math.min(s + segLen, N);
      for (let lo = s; lo < end; lo += 2 * width) {
        const mid = Math.min(lo + width, end), hi = Math.min(lo + 2 * width, end);
        let i = lo, j = mid, o = lo;
        while (i < mid && j < hi) dst[o++] = src[i] <= src[j] ? src[i++] : src[j++];
        while (i < mid) dst[o++] = src[i++];
        while (j < hi) dst[o++] = src[j++];
      }
    }
  }

  // ---- catalogue measures ----------------------------------------------------------
  function measure(F, vals) {
    const { w, h, P, luma, hue, sat } = F;
    let L = 0, hx = 0, hy = 0, same = 0, pairs = 0, diff = 0;
    for (let p = 0; p < P; p++) {
      const v = vals[p];
      L += luma[v];
      const a = hue[v] * Math.PI / 180, s = sat[v];
      hx += Math.cos(a) * s; hy += Math.sin(a) * s;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x, v = vals[p];
      if (x < (w >> 1)) { pairs++; if (v === vals[y * w + (w - 1 - x)]) same++; }
      if (x + 1 < w && v !== vals[p + 1]) diff++;
      if (y + 1 < h && v !== vals[p + w]) diff++;
    }
    const edges = (w - 1) * h + (h - 1) * w;
    let hueAngle = Math.atan2(hy, hx) * 180 / Math.PI; if (hueAngle < 0) hueAngle += 360;
    const chroma = Math.hypot(hx, hy) / P;
    return {
      lightness: L / P / 255,
      hue: chroma < 0.02 ? 400 + L / P / 255 : hueAngle,
      symmetry: pairs ? same / pairs : 1,
      busyness: edges ? diff / edges : 0,
    };
  }

  const api = {
    KEY, DEPTHS, SIZES, format, parseFormatId,
    add, divmod, mulAdd, compare, significantBytes, toNumber, fromNumber,
    toShortHex, fromHex, toDecimal,
    PATHS, ranks, mergePass, measure,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Babel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
