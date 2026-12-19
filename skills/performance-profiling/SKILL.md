---
name: performance-profiling
description: Performance profiling for web and scripts: measuring frame rate, load time, memory, and finding bottlenecks.
category: autonomy
tags: [performance, profiling, fps, memory, optimization]
source: github:vercel-labs/agent-skills
badge: vercel
repo: https://github.com/vercel-labs/agent-skills/blob/main/skills/vercel-optimize/SKILL.md
---
# Performance Profiling

## Measure First
- Record baseline metrics: load time, FPS, memory, and long tasks.
- Profile on a throttled CPU or mobile viewport as well as desktop.

## Find Bottlenecks
- Look for large assets, layout thrashing, excessive draw calls, and repeated allocations.
- Use browser performance traces and console timing.

## Optimize and Verify
- Change one thing at a time and re-measure against the baseline.
