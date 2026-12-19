---
name: solana-wallet-analysis
description: Read-only Solana wallet analysis: balances, token positions, transfer history, and funding flows.
category: solana
tags: [solana, wallet, portfolio, history, analytics]
source: github:sendaifun/skills
badge: solana
repo: https://github.com/sendaifun/skills/blob/main/skills/wallet-analysis/SKILL.md
---
# Solana Wallet Analysis

## Read-Only Workflow
- Fetch SOL balance and all token accounts owned by the wallet.
- Pull recent signatures, then fetch parsed transactions for transfers of interest.
- Group flows by counterparty and token to see where funds come from and go.

## Quality
- Convert base units with the token decimals.
- Label unknown programs by program id rather than guessing.
- Keep analysis factual: describe flows, do not attribute identities without evidence.

## Privacy
- Only analyze public addresses relevant to the project. Never request or handle private keys.
