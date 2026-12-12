# Overture

A minimalist, distraction-free chess opening repertoire studio built for Web and native iOS/iPadOS — combining canonical FEN opening graphs, FSRS-6 spaced repetition, and server-side Hyperion NNUE analysis.

## Monorepo Layout

- `packages/core`: Shared TypeScript domain engine — canonical FEN normalization, transposition-aware DAG, PGN parser/serializer, FSRS-6 scheduler, 1-to-3 move contextual drill generator, and `Lines Memorized` analytics.
- `apps/server`: Bun + TypeScript API, PostgreSQL 16 storage, Hyperion UCI worker pool, and Stripe + StoreKit 2 entitlements *(Milestone 2)*.
- `apps/web`: Minimalist responsive React + TypeScript studio served at `https://cmc-growth.com/overture/` *(Milestone 3)*.
- `apps/ios`: Native SwiftUI app for iOS 27 / iPadOS 27 with Liquid Glass chrome *(Milestone 4)*.
- `deploy`: Docker Compose & Caddy deployment configuration for `debserv`.

## Development

```bash
bun install
bun run typecheck
bun test
```

> **History Note:** The previous ChessRep v1.0 prototype is preserved at git tag `v1.0-chessrep`.
