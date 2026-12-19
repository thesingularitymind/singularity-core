---
name: physics-particle-engines
description: Particle systems and lightweight physics: emitters, forces, collisions, pooling, and stable frame rates.
category: 3d-media
tags: [particles, physics, simulation, webgl, performance]
source: github:anthropics/skills
badge: anthropic
repo: https://github.com/anthropics/skills/blob/main/skills/algorithmic-art/SKILL.md
---
# Physics and Particle Engines

## Particles
- Use pooled arrays or GPU buffers instead of allocating per frame.
- Each particle: position, velocity, life, size, color. Update with clamped delta time.
- Additive blending for glows; normal blending for smoke and dust.

## Physics
- Integrate with semi-implicit Euler for stability.
- Keep collisions simple (spheres, planes) unless the project needs more.
- Fix the timestep for simulations that must be reproducible.

## Budget
- Target 60fps: cap particle counts on mobile and scale down on low-end devices.
