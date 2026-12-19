---
name: solana-x402-agent-payments
description: How agents pay per API call on Solana with x402 and USDC: 402 quotes, sponsored fees, and budget checks.
category: solana
tags: [solana, x402, usdc, payments, agents]
source: github:sendaifun/skills
badge: x402
repo: https://github.com/sendaifun/skills
---
# Solana x402 Agent Payments

## Flow
- The agent calls a paid endpoint and receives HTTP 402 with payment requirements: network, asset (Solana USDC), amount, and payTo.
- The agent checks payTo against an allowlist, checks its USDC balance, signs a USDC transfer, and retries with the payment header.
- Many Solana x402 gateways sponsor the SOL network fee, so the payer only spends USDC.

## Guardrails
- Enforce a per-request USDC ceiling and a balance check before signing.
- Log every payment with model, amount, and transaction signature so spending is auditable.
- Keep a survival reserve so the agent can keep doing small tasks when income is low.

## References
- Solana AI hub (solana.ai) describes agents paying per API call on Solana over x402.
