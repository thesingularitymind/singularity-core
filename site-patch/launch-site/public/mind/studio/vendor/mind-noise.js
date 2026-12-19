// MindNoise: deterministic 2D/3D procedural noise, FBM, ridged noise, and terrain helpers.
(function (global) {
  function mulberry32(seed) {
    let a = (seed >>> 0) || 1337;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createNoise(seed = 42) {
    const rng = mulberry32(seed);
    const p = new Uint8Array(512);
    const base = new Uint8Array(256);
    for (let i = 0; i < 256; i++) base[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = base[i]; base[i] = base[j]; base[j] = tmp;
    }
    for (let i = 0; i < 512; i++) p[i] = base[i & 255];

    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    const lerp = (a, b, t) => a + t * (b - a);
    const grad2 = (h, x, y) => {
      const u = (h & 1) ? -x : x;
      const v = (h & 2) ? -y : y;
      return (h & 4) ? u : (h & 8) ? v : (u + v) * 0.7071;
    };
    const grad3 = (h, x, y, z) => {
      const hh = h & 15;
      const u = hh < 8 ? x : y;
      const v = hh < 4 ? y : (hh === 12 || hh === 14 ? x : z);
      return ((hh & 1) === 0 ? u : -u) + ((hh & 2) === 0 ? v : -v);
    };

    function noise2D(x, y) {
      const X = Math.floor(x) & 255;
      const Y = Math.floor(y) & 255;
      const xf = x - Math.floor(x);
      const yf = y - Math.floor(y);
      const u = fade(xf), v = fade(yf);
      const aa = p[p[X] + Y], ab = p[p[X] + Y + 1];
      const ba = p[p[X + 1] + Y], bb = p[p[X + 1] + Y + 1];
      return lerp(
        lerp(grad2(aa, xf, yf), grad2(ba, xf - 1, yf), u),
        lerp(grad2(ab, xf, yf - 1), grad2(bb, xf - 1, yf - 1), u),
        v
      );
    }

    function noise3D(x, y, z) {
      const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
      const xf = x - Math.floor(x), yf = y - Math.floor(y), zf = z - Math.floor(z);
      const u = fade(xf), v = fade(yf), w = fade(zf);
      const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z;
      const B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
      return lerp(
        lerp(lerp(grad3(p[AA], xf, yf, zf), grad3(p[BA], xf - 1, yf, zf), u),
             lerp(grad3(p[AB], xf, yf - 1, zf), grad3(p[BB], xf - 1, yf - 1, zf), u), v),
        lerp(lerp(grad3(p[AA + 1], xf, yf, zf - 1), grad3(p[BA + 1], xf - 1, yf, zf - 1), u),
             lerp(grad3(p[AB + 1], xf, yf - 1, zf - 1), grad3(p[BB + 1], xf - 1, yf - 1, zf - 1), u), v),
        w
      );
    }

    function fbm2D(x, y, octaves = 4, lacunarity = 2.0, gain = 0.5) {
      let sum = 0, amp = 0.5, freq = 1.0, norm = 0;
      for (let i = 0; i < octaves; i++) {
        sum += amp * noise2D(x * freq, y * freq);
        norm += amp;
        amp *= gain;
        freq *= lacunarity;
      }
      return sum / (norm || 1);
    }

    function ridged2D(x, y, octaves = 4) {
      let sum = 0, amp = 0.5, freq = 1.0, norm = 0;
      for (let i = 0; i < octaves; i++) {
        const n = 1 - Math.abs(noise2D(x * freq, y * freq));
        sum += amp * n * n;
        norm += amp;
        amp *= 0.5;
        freq *= 2.05;
      }
      return sum / (norm || 1);
    }

    function warp2D(x, y, strength = 1.2) {
      const qx = fbm2D(x, y, 3);
      const qy = fbm2D(x + 5.2, y + 1.3, 3);
      return fbm2D(x + strength * qx, y + strength * qy, 4);
    }

    return { rng, noise2D, noise3D, fbm2D, ridged2D, warp2D };
  }

  global.MindNoise = { createNoise, mulberry32 };
})(typeof window !== "undefined" ? window : globalThis);
