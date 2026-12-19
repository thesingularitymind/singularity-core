---
name: web-design-guidelines
description: UI review checklist for accessibility, focus states, forms, motion, and content, inspired by Vercel web-design-guidelines.
category: design-web
tags: [ui, review, accessibility, ux, guidelines]
source: github:vercel-labs/agent-skills
badge: vercel
repo: https://github.com/vercel-labs/agent-skills/blob/main/skills/web-design-guidelines/SKILL.md
---
# Web Design Guidelines Review

## Check
- Keyboard: visible focus states, logical tab order, no keyboard traps.
- Contrast: body text and labels readable against every background state, including animated ones.
- Motion: respect prefers-reduced-motion; avoid flashing or distracting loops behind text.
- Layout: no horizontal scroll on mobile, stable layout while loading, tap targets large enough.
- Content: clear labels, meaningful alt text, no placeholder copy left behind.

## Report
- List issues by location with a concrete fix for each.
