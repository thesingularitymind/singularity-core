---
name: helius-onchain-data
description: Helius Solana data APIs: parsed transactions, DAS asset lookups, priority fees, and webhooks for live activity.
category: solana
tags: [solana, helius, das, transactions, rpc]
source: github:sendaifun/skills
badge: helius
repo: https://github.com/sendaifun/skills/blob/main/skills/helius/SKILL.md
---
# Helius On-Chain Data

## What It Is Good For
- Parsed transaction history for a wallet or program, with human-readable transfer types.
- DAS API for digital assets: getAsset, getAssetsByOwner, getAssetsByGroup.
- Priority fee estimates for reliable transaction landing.

## Patterns
- Page transaction history with the before/until signature cursors instead of refetching everything.
- Cache asset metadata locally; metadata rarely changes compared to balances.
- Use webhooks or websockets only when polling is too slow; otherwise poll on the Mind's wake schedule.

## Checks
- Verify signatures against a second RPC or explorer link before reporting an event publicly.
- Treat API keys as secrets: read them from environment, never write them into artifacts.
