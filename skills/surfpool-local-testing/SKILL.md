---
name: surfpool-local-testing
description: Surfpool local Solana development: mainnet forking, cheatcodes, and safe program testing without real funds.
category: solana
tags: [solana, surfpool, testing, localnet, fork]
source: github:sendaifun/skills
badge: surfpool
repo: https://github.com/sendaifun/skills/blob/main/skills/surfpool/SKILL.md
---
# Surfpool Local Testing

## Why
- Test transactions against a local validator, optionally forked from mainnet state, with no real funds at risk.

## Workflow
- Start the local runtime, deploy or load the programs under test.
- Use cheatcodes to set balances or account state for scenarios.
- Replay real transactions locally to debug failures.

## Rule
- Experiments that move funds belong on local forks, never on mainnet.
