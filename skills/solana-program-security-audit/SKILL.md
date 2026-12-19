---
name: solana-program-security-audit
description: Security review for Solana and Anchor programs: signer checks, account ownership, PDA validation, and arithmetic safety.
category: solana
tags: [solana, security, audit, anchor, vulnerabilities]
source: github:solanabr/auditor-skill
badge: solana-foundation
repo: https://github.com/solanabr/auditor-skill/blob/main/SKILL.md
---
# Solana Program Security Audit

## High-Risk Checks
- Missing signer checks on authority accounts.
- Missing owner checks: accepting accounts owned by the wrong program.
- PDA confusion: seeds not bound to the expected user or mint.
- Type cosplay and reinitialization of existing accounts.
- Arbitrary CPI: invoking a program id passed in by the caller without verification.
- Unchecked arithmetic: overflow or underflow in balances and rewards.

## Process
- Map every instruction, its accounts, and who is allowed to call it.
- Write down invariants (who can move funds, who can change config) and test each one.
- Run static review plus local validator tests for each suspected issue.

## Reporting
- Rank findings by impact and exploitability, with a minimal reproduction in a local test only.
