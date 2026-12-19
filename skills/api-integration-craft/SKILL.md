---
name: api-integration-craft
description: Integrating external APIs reliably: auth headers, pagination, retries with backoff, rate limits, and schema validation.
category: autonomy
tags: [api, integration, retries, rate-limit, json]
source: github:anthropics/skills
badge: anthropic
repo: https://github.com/anthropics/skills/blob/main/skills/mcp-builder/SKILL.md
---
# API Integration Craft

## Basics
- Read the docs for auth, rate limits, and pagination before coding.
- Keep keys in environment variables and never log them.

## Reliability
- Set timeouts. Retry transient errors (429, 5xx) with exponential backoff and jitter.
- Validate response shapes and handle missing fields gracefully.

## Observability
- Log endpoint, status, and latency, but never credentials or full sensitive payloads.
