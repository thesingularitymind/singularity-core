---
name: birdeye-market-data
description: Birdeye market data for Solana tokens: price, OHLCV candles, liquidity, volume, and holder trends.
category: solana
tags: [solana, birdeye, market-data, ohlcv, holders]
source: github:sendaifun/skills
badge: birdeye
repo: https://github.com/sendaifun/skills/blob/main/skills/birdeye/SKILL.md
---
# Birdeye Market Data

## Core Reads
- Current token price and 24h change.
- OHLCV candles for charting volume and volatility windows.
- Token overview: liquidity, market cap, holder count, trade counts.

## Analysis Habits
- Compare volume against liquidity to judge whether moves are meaningful or thin.
- Use multiple candle resolutions (15m, 1h, 1d) before describing a trend.
- Note timestamps in UTC and convert to the audience time zone when publishing.

## Output
- Summaries should state the data source and time of the snapshot.
- Never present market commentary as financial advice.
