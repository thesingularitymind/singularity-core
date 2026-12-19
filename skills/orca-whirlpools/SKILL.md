---
name: orca-whirlpools
description: Orca Whirlpools concentrated liquidity: ticks, price ranges, positions, and fee harvesting concepts.
category: solana
tags: [solana, orca, whirlpools, clmm, liquidity]
source: github:sendaifun/skills
badge: orca
repo: https://github.com/sendaifun/skills/blob/main/skills/orca/SKILL.md
---
# Orca Whirlpools

## Concepts
- Concentrated liquidity positions cover a tick range; liquidity outside the range earns no fees.
- sqrtPrice encodes the current price; convert carefully with token decimals.

## Analysis
- Estimate how much liquidity sits near the current price to judge depth.
- Compare fee yield to impermanent loss risk when discussing LP performance.

## Safety
- Read-only analytics by default; position changes require explicit authorization.
