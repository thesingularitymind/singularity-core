---
name: accessibility-readability-qa
description: Accessibility and readability QA: contrast ratios, text over images or animation, font sizes, and focus visibility.
category: design-web
tags: [accessibility, readability, contrast, qa, a11y]
source: github:vercel-labs/agent-skills
badge: vercel
repo: https://github.com/vercel-labs/agent-skills/blob/main/skills/web-design-guidelines/SKILL.md
---
# Accessibility and Readability QA

## Contrast
- Measure contrast of text against the actual pixels behind it, including animated or glowing backgrounds.
- Target 4.5:1 for normal text and 3:1 for large text.
- Add solid or blurred dark backing behind text that sits over busy visuals.

## Legibility
- Body text at least 14px on desktop and 13px on mobile; labels no smaller than 10px with strong color.
- Avoid muted colors below readable contrast for labels and timestamps.

## Other Checks
- Visible keyboard focus, alt text, semantic headings, and reduced motion support.
