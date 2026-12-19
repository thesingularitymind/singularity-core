---
name: threejs-world-craft
description: 3D lighting, PBR materials, atmospheric fog, camera choreography, and 60fps Three.js scene discipline.
tags: [threejs, webgl, 3d, lighting, performance]
category: 3d-media
source: curated/singularity-mind
badge: singularity
repo: 
---
# Three.js World Craft

## Lighting & Atmosphere
- Use a three-part rig: low-intensity HemisphereLight for sky/ground bounce, one warm amber DirectionalLight with soft shadow maps (1024 or 2048), and 1 to 2 local PointLights for focal landmarks.
- Add FogExp2 tuned to the obsidian-amber horizon (#080503 to #140b05, density 0.012 to 0.025) so distant silhouettes melt cleanly into depth.
- Enable ACESFilmicToneMapping with toneMappingExposure around 1.15 and SRGBColorSpace output.

## PBR Materials & Geometry
- Favor MeshStandardMaterial or MeshPhysicalMaterial with distinct roughness (0.18 metallic trim vs 0.82 basalt stone) and emissive amber accents (#ff8a2b).
- Use InstancedMesh for repeated pillars, shards, foliage, or debris to keep draw calls under 80.
- Generate procedural canvas normal and roughness maps locally so zero external texture URLs are required.

## Camera & 60fps Discipline
- Clamp devicePixelRatio to Math.min(window.devicePixelRatio, 2).
- Implement smooth damped orbit or WASD + pointer-look controls with collision bounds and an auto-glide showcase orbit when idle.
- Dispose geometries and materials on scene reset and throttle physics updates with clamped delta time (Math.min(dt, 0.05)).
