import { defineConfig } from "vitest/config";
import base from "./vitest.config";

// Integration tests only (`pnpm test:integration`): the default config's include/exclude
// replaced, not merged, since the default run excludes *.integration.test.* files.
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ["test/**/*.integration.test.ts", "test/**/*.integration.test.tsx"],
    exclude: ["**/node_modules/**"],
  },
});
