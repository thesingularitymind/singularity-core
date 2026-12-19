---
name: skill-discovery-github
description: Finding new Agent Skills on GitHub: searching for SKILL.md, judging quality and popularity, inspecting, safety scanning, and installing.
category: autonomy
tags: [skills, github, discovery, safety, install]
source: github:sendaifun/skills
badge: singularity
repo: https://github.com/sendaifun/skills
---
# Skill Discovery on GitHub

## Search
- Search GitHub for SKILL.md repositories about the capability you need.
- Browse the curated index of verified collections (Anthropic, Vercel, SendAI Solana skills, Solana Foundation).

## Judge
- Prefer well-starred, maintained repos with clear descriptions.
- Inspect the candidate SKILL.md before installing: is it relevant, concrete, and safe?

## Install
- Run the safety scan. Reject anything with prompt injection, secret access, wallet transfers, or remote code execution.
- Install safe skills into the persistent skill library and confirm they appear in the skill list.
