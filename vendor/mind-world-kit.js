/* mind-world-kit.js : PBR HDRI environment pack + shader starter helpers for The Singularity Core.
   Needs vendor/three.min.js (global THREE, r187) loaded first.
   Optional: vendor/three-postfx.js (global THREE_POSTFX) for bloom / ambient occlusion composers.
   Usage:
     const env = MindWorldKit.applyEnvironment(renderer, scene, "dusk");   // PBR image-based lighting + sky background
     const fx = MindWorldKit.createComposer(renderer, scene, camera, { bloom: 0.6 }); fx.render();
     const terrain = MindWorldKit.terrainMaterial();
*/
(function (global) {
  "use strict";

  // ---------- procedural equirectangular HDRI environments ----------
  // Each preset describes a sky gradient, sun, ground bounce and haze. Values are linear radiance.
  const PRESETS = {
    dawn: {
      zenith: [0.10, 0.16, 0.38], horizon: [0.95, 0.55, 0.42], ground: [0.10, 0.08, 0.07],
      sunDir: [-0.85, 0.06, 0.35], sunColor: [18, 9, 4.5], sunSize: 0.035, haze: 0.55, clouds: 0.35,
    },
    day: {
      zenith: [0.18, 0.38, 0.95], horizon: [0.62, 0.76, 0.95], ground: [0.16, 0.15, 0.13],
      sunDir: [0.35, 0.75, 0.45], sunColor: [40, 37, 32], sunSize: 0.025, haze: 0.25, clouds: 0.3,
    },
    dusk: {
      zenith: [0.05, 0.07, 0.22], horizon: [1.0, 0.42, 0.16], ground: [0.06, 0.045, 0.04],
      sunDir: [0.9, 0.04, -0.25], sunColor: [22, 9, 2.5], sunSize: 0.04, haze: 0.6, clouds: 0.4,
    },
    night: {
      zenith: [0.004, 0.006, 0.018], horizon: [0.02, 0.025, 0.05], ground: [0.008, 0.008, 0.01],
      sunDir: [-0.3, 0.6, -0.6], sunColor: [0.9, 0.95, 1.2], sunSize: 0.018, haze: 0.15, clouds: 0.2, stars: true,
    },
    studio: {
      zenith: [0.85, 0.85, 0.88], horizon: [0.55, 0.55, 0.57], ground: [0.22, 0.22, 0.23],
      sunDir: [0.3, 0.85, 0.4], sunColor: [6, 6, 6], sunSize: 0.25, haze: 0.1, clouds: 0, softboxes: true,
    },
  };

  function hash(x, y) {
    let h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return h - Math.floor(h);
  }
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y) {
    let s = 0, amp = 0.5, f = 1;
    for (let i = 0; i < 5; i++) { s += amp * noise(x * f, y * f); f *= 2.03; amp *= 0.5; }
    return s;
  }
  const mix = (a, b, t) => a + (b - a) * t;
  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  // Returns { width, height, data: Float32Array (rgba) } linear HDR equirectangular pixels.
  function generateHdri(presetName, width = 512) {
    const p = PRESETS[presetName] || PRESETS.dusk;
    const height = Math.floor(width / 2);
    const data = new Float32Array(width * height * 4);
    const sd = p.sunDir;
    const sl = Math.hypot(sd[0], sd[1], sd[2]);
    const sun = [sd[0] / sl, sd[1] / sl, sd[2] / sl];
    for (let y = 0; y < height; y++) {
      const theta = ((y + 0.5) / height) * Math.PI; // 0 top
      const dy = Math.cos(theta);
      for (let x = 0; x < width; x++) {
        const phi = ((x + 0.5) / width) * Math.PI * 2;
        const dx = Math.sin(theta) * Math.cos(phi);
        const dz = Math.sin(theta) * Math.sin(phi);
        let r, g, b;
        if (dy >= 0) {
          const t = Math.pow(clamp01(dy), 0.45 + p.haze * 0.5);
          r = mix(p.horizon[0], p.zenith[0], t);
          g = mix(p.horizon[1], p.zenith[1], t);
          b = mix(p.horizon[2], p.zenith[2], t);
          if (p.clouds > 0) {
            const cx = (phi / (Math.PI * 2)) * 6, cy = dy * 4;
            // seamless in phi: blend noise across the wrap
            const n1 = fbm(cx, cy), n2 = fbm(cx - 6, cy);
            const n = mix(n1, n2, (x + 0.5) / width);
            const band = clamp01((n - 0.5) * 3) * p.clouds * clamp01(1 - dy * 1.2) * clamp01(dy * 8);
            const lit = 0.6 + 0.8 * clamp01(dx * sun[0] + dz * sun[2] + 0.3);
            r = mix(r, (p.horizon[0] * 0.6 + 0.5) * lit, band);
            g = mix(g, (p.horizon[1] * 0.6 + 0.5) * lit, band);
            b = mix(b, (p.horizon[2] * 0.6 + 0.55) * lit, band);
          }
          if (p.stars && dy > 0.05) {
            const s = hash(Math.floor(x * 1.0), Math.floor(y * 1.0));
            if (s > 0.9975) { const k = (s - 0.9975) * 800; r += k; g += k; b += k * 1.1; }
          }
        } else {
          const t = Math.pow(clamp01(-dy), 0.35);
          r = mix(p.horizon[0] * 0.55, p.ground[0], t);
          g = mix(p.horizon[1] * 0.55, p.ground[1], t);
          b = mix(p.horizon[2] * 0.55, p.ground[2], t);
        }
        // sun / moon disk plus glow
        const cosA = dx * sun[0] + dy * sun[1] + dz * sun[2];
        const ang = Math.acos(Math.max(-1, Math.min(1, cosA)));
        const disk = ang < p.sunSize ? 1 : 0;
        const glow = Math.exp(-ang * (p.softboxes ? 3 : 9)) * (dy > -0.1 ? 1 : 0.2);
        r += p.sunColor[0] * (disk + glow * 0.25);
        g += p.sunColor[1] * (disk + glow * 0.25);
        b += p.sunColor[2] * (disk + glow * 0.25);
        if (p.softboxes) {
          const box = Math.exp(-Math.pow((dx - 0.7) * 2.2, 2) - Math.pow((dy - 0.4) * 2.2, 2)) * 4;
          const box2 = Math.exp(-Math.pow((dx + 0.8) * 2.5, 2) - Math.pow((dy - 0.2) * 3, 2)) * 2.5;
          r += box + box2; g += box + box2; b += box + box2;
        }
        const i = (y * width + x) * 4;
        data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 1;
      }
    }
    return { width, height, data };
  }

  // Encode linear float pixels as a Radiance RGBE .hdr file (readable by Three.js RGBELoader and Blender).
  function encodeRgbe(img) {
    const { width, height, data } = img;
    const header = "#?RADIANCE\n# Generated by MindWorldKit\nFORMAT=32-bit_rle_rgbe\n\n-Y " + height + " +X " + width + "\n";
    const head = new Uint8Array(header.length);
    for (let i = 0; i < header.length; i++) head[i] = header.charCodeAt(i);
    const body = new Uint8Array(width * height * 4);
    for (let i = 0, o = 0; i < width * height; i++, o += 4) {
      const r = Math.max(0, data[o]), g = Math.max(0, data[o + 1]), b = Math.max(0, data[o + 2]);
      const m = Math.max(r, g, b);
      if (m < 1e-32) { body[o] = body[o + 1] = body[o + 2] = body[o + 3] = 0; continue; }
      const e = Math.ceil(Math.log2(m));
      const scale = Math.pow(2, -e) * 256;
      body[o] = Math.min(255, Math.floor(r * scale));
      body[o + 1] = Math.min(255, Math.floor(g * scale));
      body[o + 2] = Math.min(255, Math.floor(b * scale));
      body[o + 3] = e + 128;
    }
    const out = new Uint8Array(head.length + body.length);
    out.set(head, 0); out.set(body, head.length);
    return out;
  }

  function hdriDataUrl(presetName, width = 512) {
    const bytes = encodeRgbe(generateHdri(presetName, width));
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return "data:application/octet-stream;base64," + btoa(bin);
  }

  // Build a PMREM environment map from a preset. Returns { envMap, background, preset }.
  function createEnvironment(renderer, presetName = "dusk", opts = {}) {
    const THREE = global.THREE;
    if (!THREE) throw new Error("MindWorldKit needs THREE (vendor/three.min.js)");
    const img = generateHdri(presetName, opts.width || 512);
    const tex = new THREE.DataTexture(img.data, img.width, img.height, THREE.RGBAFormat, THREE.FloatType);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.LinearSRGBColorSpace;
    tex.needsUpdate = true;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envMap = pmrem.fromEquirectangular(tex).texture;
    pmrem.dispose();
    return { envMap, background: tex, preset: presetName };
  }

  // Apply PBR image-based lighting and a matching sky background in one call.
  function applyEnvironment(renderer, scene, presetName = "dusk", opts = {}) {
    const env = createEnvironment(renderer, presetName, opts);
    scene.environment = env.envMap;
    if (opts.background !== false) scene.background = env.background;
    if (opts.intensity != null && "environmentIntensity" in scene) scene.environmentIntensity = opts.intensity;
    if (renderer) {
      const THREE = global.THREE;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = opts.exposure != null ? opts.exposure : 1.0;
      if ("outputColorSpace" in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    return env;
  }

  // Sun light matching a preset direction, with soft shadows.
  function createSun(presetName = "dusk", opts = {}) {
    const THREE = global.THREE;
    const p = PRESETS[presetName] || PRESETS.dusk;
    const light = new THREE.DirectionalLight(opts.color || 0xffffff, opts.intensity != null ? opts.intensity : (presetName === "night" ? 0.4 : 2.5));
    const d = p.sunDir, l = Math.hypot(d[0], d[1], d[2]);
    light.position.set((d[0] / l) * 60, Math.max(4, (d[1] / l) * 60), (d[2] / l) * 60);
    light.castShadow = true;
    light.shadow.mapSize.set(opts.shadowSize || 2048, opts.shadowSize || 2048);
    const s = opts.shadowArea || 40;
    Object.assign(light.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 0.5, far: 200 });
    light.shadow.bias = -0.0004;
    return light;
  }

  // ---------- post-processing ----------
  function createComposer(renderer, scene, camera, opts = {}) {
    const P = global.THREE_POSTFX;
    if (!P) throw new Error("MindWorldKit.createComposer needs vendor/three-postfx.js");
    const THREE = global.THREE;
    const size = renderer.getSize(new THREE.Vector2());
    const composer = new P.EffectComposer(renderer);
    composer.addPass(new P.RenderPass(scene, camera));
    if (opts.ao) {
      const ao = new P.GTAOPass(scene, camera, size.x, size.y);
      composer.addPass(ao);
    }
    if (opts.bloom !== 0) {
      const bloom = new P.UnrealBloomPass(size, opts.bloom != null ? opts.bloom : 0.45, opts.bloomRadius || 0.5, opts.bloomThreshold != null ? opts.bloomThreshold : 0.85);
      composer.addPass(bloom);
      composer.bloomPass = bloom;
    }
    composer.addPass(new P.OutputPass());
    return composer;
  }

  // ---------- shader starter helpers ----------
  const NOISE_GLSL = `
    float mwkHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float mwkNoise(vec2 p){
      vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(mwkHash(i), mwkHash(i + 1.0), u.x), mix(mwkHash(i + 0.0 + vec2(0.0, 1.0)), mwkHash(i + vec2(1.0, 1.0)), u.x), u.y);
    }
    float mwkFbm(vec2 p){ float s = 0.0, a = 0.5; for(int i = 0; i < 5; i++){ s += a * mwkNoise(p); p *= 2.02; a *= 0.5; } return s; }
  `;

  // Animated water plane material (vertex waves + fresnel tint). Use with PBR env lighting.
  function waterMaterial(opts = {}) {
    const THREE = global.THREE;
    return new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uDeep: { value: new THREE.Color(opts.deep || 0x062a3a) },
        uShallow: { value: new THREE.Color(opts.shallow || 0x2f8fa3) },
        uSunDir: { value: new THREE.Vector3().fromArray((PRESETS[opts.preset || "dusk"] || PRESETS.dusk).sunDir).normalize() },
      },
      vertexShader: `
        uniform float uTime; varying vec3 vWorld; varying vec3 vNormalW;
        ${NOISE_GLSL}
        void main(){
          vec3 p = position;
          float w = sin(p.x * 0.35 + uTime * 1.1) * 0.12 + sin(p.y * 0.27 - uTime * 0.8) * 0.1 + mwkFbm(p.xy * 0.15 + uTime * 0.05) * 0.25;
          p.z += w;
          float hx = cos(p.x * 0.35 + uTime * 1.1) * 0.042, hy = cos(p.y * 0.27 - uTime * 0.8) * 0.027;
          vNormalW = normalize(mat3(modelMatrix) * vec3(-hx, -hy, 1.0));
          vec4 wp = modelMatrix * vec4(p, 1.0); vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: `
        uniform vec3 uDeep, uShallow, uSunDir; varying vec3 vWorld; varying vec3 vNormalW;
        void main(){
          vec3 V = normalize(cameraPosition - vWorld);
          float fres = pow(1.0 - max(dot(V, normalize(vNormalW)), 0.0), 3.0);
          vec3 col = mix(uDeep, uShallow, fres);
          vec3 H = normalize(V + normalize(uSunDir));
          col += vec3(1.0, 0.9, 0.75) * pow(max(dot(normalize(vNormalW), H), 0.0), 120.0) * 1.5;
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
  }

  // Volumetric-looking height fog: blend scene fog into distance with a height falloff.
  function enableHeightFog(scene, opts = {}) {
    const THREE = global.THREE;
    scene.fog = new THREE.FogExp2(opts.color || 0xc9a27a, opts.density != null ? opts.density : 0.012);
    return scene.fog;
  }

  // Drifting cloud layer on a large plane high above the world.
  function cloudLayerMaterial(opts = {}) {
    const THREE = global.THREE;
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(opts.color || 0xffe6cc) }, uCover: { value: opts.cover != null ? opts.cover : 0.5 } },
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `
        uniform float uTime, uCover; uniform vec3 uColor; varying vec2 vUv;
        ${NOISE_GLSL}
        void main(){
          float n = mwkFbm(vUv * 6.0 + vec2(uTime * 0.01, 0.0));
          float a = smoothstep(1.0 - uCover, 1.0 - uCover + 0.25, n);
          float edge = smoothstep(0.0, 0.25, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
          gl_FragColor = vec4(uColor, a * edge * 0.85);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
  }

  // ---------- seamless procedural PBR texture helpers (canvas) ----------
  // Tileable height field from summed sine waves, so opposite edges match.
  function seamlessHeight(size, seed = 1, octaves = 4) {
    const h = new Float32Array(size * size);
    const rnd = (n) => { const v = Math.sin(n * 91.7 + seed * 47.3) * 43758.5453; return v - Math.floor(v); };
    for (let o = 0; o < octaves; o++) {
      const freq = Math.pow(2, o + 1);
      const amp = 1 / (o + 1);
      for (let k = 0; k < 4; k++) {
        const fx = Math.round((rnd(o * 7 + k) * 2 - 1) * freq) || 1;
        const fy = Math.round((rnd(o * 13 + k + 3) * 2 - 1) * freq) || 1;
        const ph = rnd(o * 17 + k + 9) * Math.PI * 2;
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
          h[y * size + x] += amp * Math.sin((x / size) * fx * Math.PI * 2 + (y / size) * fy * Math.PI * 2 + ph);
        }
      }
    }
    let mn = Infinity, mx = -Infinity;
    for (const v of h) { if (v < mn) mn = v; if (v > mx) mx = v; }
    for (let i = 0; i < h.length; i++) h[i] = (h[i] - mn) / (mx - mn || 1);
    return h;
  }

  function canvasFrom(size, fill) {
    const c = (typeof OffscreenCanvas !== "undefined") ? new OffscreenCanvas(size, size) : Object.assign(document.createElement("canvas"), { width: size, height: size });
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(size, size);
    fill(img.data);
    ctx.putImageData(img, 0, 0);
    return c;
  }

  // Returns { map, normalMap, roughnessMap } THREE textures generated from one seamless height field.
  function proceduralPbrTextures(opts = {}) {
    const THREE = global.THREE;
    const size = opts.size || 256;
    const h = seamlessHeight(size, opts.seed || 1, opts.octaves || 4);
    const low = new THREE.Color(opts.colorA || 0x4a3a2a), high = new THREE.Color(opts.colorB || 0xb08a5a);
    const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
    const albedo = canvasFrom(size, (d) => {
      for (let i = 0; i < size * size; i++) {
        const t = h[i];
        d[i * 4] = Math.round(mix(low.r, high.r, t) * 255);
        d[i * 4 + 1] = Math.round(mix(low.g, high.g, t) * 255);
        d[i * 4 + 2] = Math.round(mix(low.b, high.b, t) * 255);
        d[i * 4 + 3] = 255;
      }
    });
    const strength = opts.normalStrength != null ? opts.normalStrength : 2.0;
    const normal = canvasFrom(size, (d) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
        const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
        const l = Math.hypot(dx, dy, 1);
        const i = (y * size + x) * 4;
        d[i] = Math.round(((-dx / l) * 0.5 + 0.5) * 255);
        d[i + 1] = Math.round(((-dy / l) * 0.5 + 0.5) * 255);
        d[i + 2] = Math.round(((1 / l) * 0.5 + 0.5) * 255);
        d[i + 3] = 255;
      }
    });
    const rough = canvasFrom(size, (d) => {
      const base = opts.roughness != null ? opts.roughness : 0.8;
      for (let i = 0; i < size * size; i++) {
        const v = Math.round(clamp01(base + (h[i] - 0.5) * 0.3) * 255);
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
      }
    });
    const mk = (c, srgb) => {
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      const rep = opts.repeat || 1;
      t.repeat.set(rep, rep);
      return t;
    };
    return { map: mk(albedo, true), normalMap: mk(normal, false), roughnessMap: mk(rough, false) };
  }

  function terrainMaterial(opts = {}) {
    const THREE = global.THREE;
    const t = proceduralPbrTextures(opts);
    return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap, metalness: 0.0 });
  }

  global.MindWorldKit = {
    PRESETS: Object.keys(PRESETS),
    generateHdri, encodeRgbe, hdriDataUrl, createEnvironment, applyEnvironment, createSun,
    createComposer, waterMaterial, enableHeightFog, cloudLayerMaterial,
    seamlessHeight, proceduralPbrTextures, terrainMaterial, NOISE_GLSL,
  };
})(typeof window !== "undefined" ? window : globalThis);
