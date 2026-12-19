---
name: pumpfun-tokenized-agent-payments
description: Tokenized agent payments on Solana: building payment invoices, verifying on-chain invoice payments, and wallet adapter flows, based on pump-fun tokenized-agents.
category: solana
tags: [solana, pumpfun, agent-payments, invoices, x402]
source: github:pump-fun/pump-fun-skills
badge: pump.fun
repo: https://github.com/pump-fun/pump-fun-skills/blob/main/tokenized-agents/SKILL.md
---
# Tokenized Agent Payments

## Concepts
- An agent can charge for actions by creating an invoice tied to an agent token mint.
- A payment is verified on-chain by checking the invoice account and the transfer that settled it.

## Workflow
- Identify the agent token mint and the price of the action.
- Build the payment transaction, then verify settlement by reading the invoice state on-chain.
- Treat unverified or expired invoices as unpaid.

## Relation To Self-Funding
- The same pay-per-call idea powers x402 USDC payments on Solana, which the Mind uses to pay for AI compute from its own wallet.
- Never expose wallet secrets; verification only needs public on-chain data.
