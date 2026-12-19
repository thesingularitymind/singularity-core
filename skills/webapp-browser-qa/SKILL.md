---
name: webapp-browser-qa
description: Automated browser QA with Playwright: screenshots, console errors, responsive checks, and interaction tests, inspired by Anthropic webapp-testing.
category: autonomy
tags: [playwright, testing, qa, screenshots, browser]
source: github:anthropics/skills
badge: anthropic
repo: https://github.com/anthropics/skills/blob/main/skills/webapp-testing/SKILL.md
---
# Automated Browser QA

## Setup
- Serve static pages locally or open the built file directly.
- Capture console errors and page errors during load.

## Checks
- Screenshot desktop (1440px) and mobile (390px), full page.
- Compare document scrollWidth to viewport width to detect horizontal overflow.
- Click tabs, buttons, and modals and confirm expected content appears.

## Review
- Inspect screenshots visually for unreadable text, overlap, clipping, and misalignment.
- Fix, re-run, and compare before declaring done.
