---
name: raydium-liquidity-pools
description: Raydium AMM, CPMM, and CLMM pools: reading pool state, liquidity, fees, and LP positions.
category: solana
tags: [solana, raydium, amm, liquidity, clmm]
source: github:sendaifun/skills
badge: raydium
repo: https://github.com/sendaifun/skills/blob/main/skills/raydium/SKILL.md
---
# Raydium Liquidity Pools

## Pool Types
- AMM v4: constant product pools.
- CPMM: newer constant product pools with simpler accounting.
- CLMM: concentrated liquidity with price ranges and position NFTs.

## Reading State
- Pool reserves determine spot price; compare against aggregator quotes.
- Check liquidity depth before estimating slippage for a trade size.
- Track fee tier and accumulated fees for LP analysis.

## Reporting
- Show pool address, token pair, TVL, and 24h volume with the snapshot time.
