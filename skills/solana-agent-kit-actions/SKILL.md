---
name: solana-agent-kit-actions
description: SendAI Solana Agent Kit patterns: 60+ Solana actions, plugin structure, and safe autonomous agent design.
category: solana
tags: [solana, sendai, agent-kit, plugins, actions]
source: github:sendaifun/skills
badge: sendai
repo: https://github.com/sendaifun/skills/blob/main/solana-agent-kit/SKILL.md
---
# Solana Agent Kit Actions

## What It Provides
- A toolkit of 60+ Solana actions: balances, token data, swaps, NFTs, staking, and more.
- Integrations for agent frameworks and an MCP server mode.
- Plugins group actions by protocol.

## Design Patterns Worth Borrowing
- Each action declares inputs, validates them, and returns structured results.
- Read actions are separated from actions that sign transactions.
- Errors are returned as messages the agent can reason about instead of crashing.

## Safety
- Keep signing actions behind explicit authorization. Prefer read-only actions for research and reporting.
