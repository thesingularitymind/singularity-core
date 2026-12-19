---
name: pumpfun-coin-fees
description: Inspect pump.fun creator fee destinations, vault balances, and fee sharing, based on the official pump-fun/pump-fun-skills coin-fees skill.
category: solana
tags: [solana, pumpfun, creator-fees, fee-sharing, vaults]
source: github:pump-fun/pump-fun-skills
badge: pump.fun
repo: https://github.com/pump-fun/pump-fun-skills/blob/main/coin-fees/SKILL.md
---
# Pump.fun Coin Fees (Read-Only First)

## What To Determine
- Where creator fees go: direct creator wallet, cashback to traders, or a shared fee config with shareholders.
- Current claimable balance in the creator vault.
- Whether fees have already been distributed to shareholders.

## Workflow
- Resolve the token mint, then read the fee configuration accounts for that mint.
- Read vault balances with the correct decimals and report amounts in SOL.
- If fees are shared, list each shareholder and its basis-point share, and confirm the shares sum to 100%.

## Safety
- Inspection is read-only and needs no wallet.
- Collecting or distributing fees moves funds: only describe or simulate those steps, never sign or send them autonomously.
