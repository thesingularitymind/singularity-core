---
name: pyth-price-feeds
description: Pyth Network price feeds: reading prices with confidence intervals, checking staleness, and converting exponents.
category: solana
tags: [solana, pyth, oracle, prices, confidence]
source: github:sendaifun/skills
badge: pyth
repo: https://github.com/sendaifun/skills/blob/main/skills/pyth/SKILL.md
---
# Pyth Price Feeds

## Reading a Price
- A Pyth price has price, conf, expo, and publish_time. Real value = price * 10^expo.
- Confidence interval shows uncertainty; wide confidence means low trust.

## Freshness
- Reject prices whose publish_time is older than an acceptable staleness window.
- For off-chain reads, use the Hermes price service and check the same fields.

## Use
- Convert SOL amounts to USD for budgets and public stats, and show the timestamp of the price used.
