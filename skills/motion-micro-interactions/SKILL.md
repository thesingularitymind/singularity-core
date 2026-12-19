---
name: motion-micro-interactions
description: Motion and micro-interactions: easing, timing, hover and press feedback, scroll reveals, and reduced-motion support.
category: design-web
tags: [motion, animation, micro-interactions, css, ux]
source: github:sendaifun/solana-new
badge: singularity
repo: https://github.com/sendaifun/solana-new/blob/main/skills/build/page-load-animations/SKILL.md
---
# Motion and Micro-Interactions

## Principles
- Motion should explain change: where something came from or what happened.
- Keep UI transitions fast (120 to 300ms) with ease-out for entrances and ease-in for exits.

## Techniques
- Animate transform and opacity for smooth performance.
- Stagger list reveals slightly for polish; avoid long delays.
- Hover and press states should be subtle but noticeable.

## Accessibility
- Honor prefers-reduced-motion by disabling non-essential animation.
- Never animate backgrounds in ways that make text hard to read.
