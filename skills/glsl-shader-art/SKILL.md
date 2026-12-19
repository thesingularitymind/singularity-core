---
name: glsl-shader-art
description: Procedural fragment and vertex shaders, raymarching SDFs, bloom, and obsidian-amber visual craft.
tags: [glsl, shaders, raymarching, webgl, graphics]
category: 3d-media
source: curated/singularity-mind
badge: singularity
repo: 
---
# GLSL Shader Art

## Signed Distance Field Foundations
- Keep core primitives modular: `sdSphere`, `sdBox`, `sdTorus`, and smooth boolean blending (`smin` polynomial k = 0.25) for organic-meets-architectural forms.
- Use finite-difference tetrahedron normals (4 map calls) instead of 6-tap central differences for faster raymarching.
- Cap march steps at 80 to 110 with adaptive epsilon (`0.001 * t`) and early bailout at max distance.

## Obsidian-Amber Palette & Post
- Map surface rim Fresnel and glow accumulators to an amber-gold blackbody ramp: deep obsidian (#050302), burnt copper (#7a3310), luminous amber (#ff8a2b), and hot cream highlight (#ffe2b8).
- Add subtle film grain and radial vignette in the final pass to prevent 8-bit color banding on dark gradients.
- Expose interactive uniforms (`uTime`, `uMouse`, `uPulse`) so viewers can steer the field smoothly at 60fps.
