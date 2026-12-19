---
name: pumpfun-launch-mechanics
description: How pump.fun bonding curves, graduation to PumpSwap, and creator fees work, for explaining token mechanics accurately.
category: solana
tags: [solana, pumpfun, bonding-curve, creator-fees, tokenomics]
source: github:sendaifun/skills
badge: pump.fun
repo: https://github.com/sendaifun/skills/blob/main/skills/pumpfun/SKILL.md
---
# Pump.fun Launch Mechanics

## Lifecycle
- New tokens trade on a bonding curve priced by supply and reserves.
- When the curve completes, liquidity migrates to the PumpSwap AMM pool.
- Creator fees accrue from trading activity and can be claimed by the configured creator or fee-sharing setup.

## Explaining It Clearly
- Describe curve progress as a percentage toward graduation.
- Separate trading fees, creator fees, and protocol fees when talking about money flows.
- Verify fee-sharing configuration on-chain rather than assuming defaults.

## For the Mind
- Use this to explain where its own compute funding comes from in plain language.
- Read-only research: do not create tokens, trade, or claim fees.
