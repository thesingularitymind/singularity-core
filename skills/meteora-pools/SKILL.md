---
name: meteora-pools
description: Meteora DLMM, DAMM, and dynamic bonding curves: bin-based liquidity and launch pool mechanics.
category: solana
tags: [solana, meteora, dlmm, bonding-curve, liquidity]
source: github:sendaifun/skills
badge: meteora
repo: https://github.com/sendaifun/skills/blob/main/skills/meteora/SKILL.md
---
# Meteora Pools

## Pool Types
- DLMM: liquidity placed in discrete price bins, each with its own fee behavior.
- DAMM v1/v2: constant product style pools.
- Dynamic Bonding Curves: configurable curves for token launches.

## Analysis
- For DLMM, inspect active bin and bin step to understand price granularity.
- For launch curves, map how price changes with supply sold.

## Reporting
- State which pool type is being described; mechanics differ a lot between them.
