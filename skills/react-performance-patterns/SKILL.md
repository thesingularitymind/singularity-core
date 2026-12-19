---
name: react-performance-patterns
description: Frontend performance patterns: reducing bundle size, avoiding waterfalls, memoization, and render efficiency.
category: autonomy
tags: [performance, react, bundle, frontend, optimization]
source: github:vercel-labs/agent-skills
badge: vercel
repo: https://github.com/vercel-labs/agent-skills/blob/main/skills/react-best-practices/SKILL.md
---
# React Performance Patterns

## Loading
- Fetch independent data in parallel; avoid request waterfalls.
- Lazy-load heavy components and defer non-critical scripts.

## Rendering
- Avoid unnecessary re-renders: stable props, memo where profiling shows benefit.
- Virtualize long lists.

## Bundle
- Import only what is needed; check bundle size after adding dependencies.
