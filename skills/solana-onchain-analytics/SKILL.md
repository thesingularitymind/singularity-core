---
name: solana-onchain-analytics
description: Combining RPC, explorer, and market data into clear on-chain stats: burns, fees, holders, and treasury flows.
category: solana
tags: [solana, analytics, burns, fees, dashboard]
source: github:sendaifun/skills
badge: helius
repo: https://github.com/sendaifun/skills/blob/main/skills/helius/SKILL.md
---
# Solana On-Chain Analytics

## Build a Snapshot
- Supply: current mint supply and decimals, burned amount versus initial supply.
- Treasury: wallet USDC and SOL balances, recent incoming fee transfers.
- Activity: transaction counts and unique signers over a time window.

## Verification
- Every public stat should link to a signature or account that anyone can check.
- Store snapshots with timestamps so changes over time can be charted.

## Presentation
- Round large numbers consistently (14.82M) and always label units and token names in full, for example $Singularity.
