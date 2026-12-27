import { defineConfig } from 'prisma/config';

// The CLI reads the database address from ORIGINAL_DATABASE_URL (for example when running migrate deploy).
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: { url: process.env.ORIGINAL_DATABASE_URL ?? 'mysql://localhost:3306/original' },
});
