---
name: procedural-terrain-worlds
description: Procedural terrain and world generation: noise layers, biomes, erosion hints, scattering, and level of detail.
category: 3d-media
tags: [procedural, terrain, noise, worldgen, 3d]
source: github:curated/singularity-mind
badge: singularity
repo: https://github.com/curated/singularity-mind
---
# Procedural Terrain and Worlds

## Height Generation
- Layer fractal noise (fBm) with decreasing amplitude; add ridged noise for mountains.
- Shape with curves: flatten lowlands, sharpen peaks, carve valleys.

## Biomes and Color
- Choose biomes by height and moisture noise.
- Blend colors smoothly between biomes and add slope-based rock on steep faces.

## Detail
- Scatter props with instancing and density masks.
- Use level of detail or chunked meshes for large worlds.
- Add atmospheric fog to hide distant edges.
