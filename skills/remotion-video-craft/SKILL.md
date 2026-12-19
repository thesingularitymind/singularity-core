---
name: remotion-video-craft
description: Programmatic video with Remotion: compositions, frame-based animation, sequencing, audio sync, and rendering.
category: 3d-media
tags: [video, remotion, animation, render, motion]
source: github:remotion-dev/skills
badge: remotion
repo: https://github.com/remotion-dev/skills/blob/main/skills/remotion-best-practices/SKILL.md
---
# Remotion Video Craft

## Structure
- Define a composition with width, height, fps, and durationInFrames.
- Animate with useCurrentFrame and interpolate or spring; never rely on CSS time-based animation.

## Sequencing
- Use Sequence and Series to time scenes; premount sequences to avoid flicker.
- Sync audio by placing it at frame offsets and trimming with startFrom/endAt.

## Rendering
- Preview key frames as stills before a full render.
- Keep text legible: large type, strong contrast, and safe margins for mobile viewing.
