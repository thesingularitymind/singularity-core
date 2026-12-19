---
name: solana-development
description: Solana accounts, PDAs, transactions, token programs, and debugging on-chain errors, grounded in the Solana Foundation dev skill.
category: solana
tags: [solana, anchor, pda, transactions, tokens]
source: github:solana-foundation/solana-dev-skill
badge: solana-foundation
repo: https://github.com/solana-foundation/solana-dev-skill/blob/main/skills/solana-dev/SKILL.md
---
# Solana Development

## Mental Model
- Everything is an account: programs are executable accounts, data lives in separate accounts owned by a program.
- PDAs are derived addresses with no private key; seeds must be documented and verified by the program.
- Transactions are atomic. Keep instructions small, set compute budget explicitly when a call is heavy.

## Building
- Prefer maintained client libraries (@solana/kit or @solana/web3.js) and typed instruction builders over hand-rolled buffers.
- For tokens, distinguish SPL Token and Token-2022, and always resolve the associated token account before reading balances.
- Simulate every transaction before sending (simulateTransaction) and read program logs to diagnose failures.

## Debugging Checklist
- "Account not found": wrong PDA seeds, missing ATA, or wrong cluster.
- "insufficient funds for rent": payer lacks lamports for account creation.
- Versioned transactions: pass maxSupportedTransactionVersion when fetching.

## Safety
- Read-only by default. Never sign or broadcast a transaction unless the session explicitly authorizes it.
