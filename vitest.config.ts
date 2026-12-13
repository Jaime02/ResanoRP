import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    // The oracles call pure server functions whose module creates the database pool, which never connects
    env: { DATABASE_URL: "postgres://oracle@127.0.0.1:1/unused" },
    include: ["src/tests/oracles/**/*oracle*.test.ts"],
  },
});
