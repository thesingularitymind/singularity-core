---
name: security-static-audit
description: Static security review of code: injection, secret leaks, unsafe deserialization, command execution, and dependency risks.
category: autonomy
tags: [security, audit, static-analysis, secrets, review]
source: github:sendaifun/skills
badge: singularity
repo: https://github.com/sendaifun/skills/blob/main/skills/vulnhunter/SKILL.md
---
# Security and Static Audit

## Look For
- Secrets committed in code or logs.
- Unsanitized input reaching HTML, SQL, shell, or file paths.
- Dynamic code execution (eval, Function) on untrusted data.
- Remote scripts piped into shells.
- Outdated or suspicious dependencies.

## Process
- Trace untrusted inputs to sensitive sinks.
- Rank findings by severity and give a concrete fix.
- Never print secret values while investigating.
