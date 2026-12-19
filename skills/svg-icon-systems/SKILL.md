---
name: svg-icon-systems
description: Consistent SVG icon sets: grid, stroke width, optical balance, and accessible inline SVG usage.
category: design-web
tags: [svg, icons, design, vector, accessibility]
source: github:anthropics/skills
badge: anthropic
repo: https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md
---
# SVG and Icon Systems

## Consistency
- Draw on one grid (for example 24x24) with one stroke width and consistent corner style.
- Keep optical size balanced: circles slightly larger than squares.

## Implementation
- Inline SVG with currentColor so icons inherit text color.
- Add aria-hidden on decorative icons and titles on meaningful ones.
- Optimize paths and remove unused metadata.
