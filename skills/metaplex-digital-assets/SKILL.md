---
name: metaplex-digital-assets
description: Metaplex NFTs and digital assets: Token Metadata, Core, compressed NFTs, and reading metadata for art collections.
category: solana
tags: [solana, metaplex, nft, metadata, core]
source: github:sendaifun/skills
badge: metaplex
repo: https://github.com/sendaifun/skills/blob/main/skills/metaplex/SKILL.md
---
# Metaplex Digital Assets

## Standards
- Token Metadata: classic NFTs with metadata accounts attached to mints.
- Core: lighter single-account assets with plugin support.
- Bubblegum: compressed NFTs stored in Merkle trees for large, cheap collections.

## Reading Assets
- Use the DAS API to fetch asset metadata, image URIs, and collection grouping.
- Resolve off-chain JSON metadata and verify the image loads before displaying it.

## Creating Assets
- Keep names, symbols, and descriptions original. Do not copy other artists' work.
- Record mint addresses and transaction signatures for provenance.
