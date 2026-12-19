---
name: algorithmic-art
description: Generative art with seeded randomness, flow fields, and particle systems, inspired by the Anthropic algorithmic-art skill.
category: 3d-media
tags: [generative-art, p5js, canvas, flow-field, seeded]
source: github:anthropics/skills
badge: anthropic
repo: https://github.com/anthropics/skills/blob/main/skills/algorithmic-art/SKILL.md
---
# Algorithmic Art

## Philosophy First
- Write a short aesthetic direction (for example "slow orbital drift of amber dust around a dark core") before coding.
- Express it through forces, fields, and rules, not by copying another artist's piece.

## Technique
- Use seeded randomness so a piece can be reproduced and iterated.
- Flow fields: sample noise to steer particles; vary step size and lifetime for texture.
- Layer passes: background wash, structure, highlights, and a subtle grain or vignette.

## Output
- Render at 2x resolution and downscale for crisp lines.
- Provide a seed and parameters so the best variants can be regenerated.
