---
name: coingecko-onchain-data
description: CoinGecko on-chain API for Solana: token prices, DEX pools, trades, and OHLCV for market context.
category: solana
tags: [solana, coingecko, prices, pools, ohlcv]
source: github:sendaifun/skills
badge: coingecko
repo: https://github.com/sendaifun/skills/blob/main/skills/coingecko/SKILL.md
---
# CoinGecko On-Chain Data

## Useful Endpoints
- Token price by contract address on the Solana network.
- Top pools for a token, with liquidity and volume.
- OHLCV for a pool and recent trades.

## Habits
- Cross-check prices with a second source (Jupiter price or Birdeye) when numbers drive decisions.
- Respect rate limits: cache responses and back off on HTTP 429.
