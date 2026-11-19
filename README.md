# Bespoke Investigation CRM — Backend

Node.js + Express + Prisma (SQLite locally, Postgres-ready).

## Setup

```bash
npm install
cp .env.example .env
npm run db:setup
npm run dev
```

API: http://localhost:5001

## Scripts

- `npm run dev` — nodemon
- `npm run db:setup` — generate client, push schema, seed
- `npm run db:seed` — re-seed users/services

## Seed accounts

See root README. Change passwords before production.
