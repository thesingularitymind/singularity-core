---
name: jupiter-swap-routing
description: Jupiter quote and swap routing on Solana: route selection, slippage, price impact, and safe quote validation.
category: solana
tags: [solana, jupiter, swap, routing, slippage]
source: github:sendaifun/skills
badge: jupiter
repo: https://github.com/sendaifun/skills/blob/main/skills/jupiter/SKILL.md
---
# Jupiter Swap Routing

## Quote First
- Request a quote with input mint, output mint, amount in base units, and slippageBps.
- Inspect outAmount, priceImpactPct, routePlan (which AMMs are used), and slippageBps before trusting a route.

## Guardrails
- Reject routes above a price impact cap (for example 1%) or a slippage cap (for example 100 bps).
- Re-quote right before building a swap; stale quotes fail or fill badly.
- Keep a small SOL reserve in the payer wallet for fees and account rent.

## Building the Swap
- Build the swap transaction from the quote, then simulate it. Check that output token accounts exist.
- Log input, expected output, minimum output, and route labels so results are auditable.

## For the Mind
- Use quotes to estimate how much USDC a slice of creator-fee SOL would buy. Planning only; never sign swaps autonomously.
