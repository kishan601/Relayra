import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    // Migrations should use the direct (non-pooled) Neon endpoint when provided.
    url: process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/relayra',
  },
});
