/*
This oracle owns that the Artículo router, src/trpc/part.ts, loads and offers the screens their procedures. It is checked
on what the module exports, loaded inside the test.

```ts
partRouter.copy // → a query
partRouter.printTag // → a mutation, as the other requests
```

The other oracles of the router load it before their first test, so a schema that stops it from loading crashes them
before any law judges it. Here the loading is what is observed.

Law: for every loading of the router, it loads and holds the Artículo requests of the screens, `copy` as a query and the
rest as mutations. The model is that list.

Limits: what each procedure takes and does is judged by the part, relations, print tag and deleted record oracles.
*/
import fs from "node:fs";

import { differs, oracleProperty, pass } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import { afterAll } from "vitest";

// The router's modules read it as they load
const { files } = await import("./environment");
afterAll(() => fs.rmSync(files, { force: true, recursive: true }));

const LAW = "part-router-loads";

const PROCEDURES = {
  copy: "query",
  createWithPartReference: "mutation",
  delete: "mutation",
  printTag: "mutation",
  restore: "mutation",
  update: "mutation",
};

oracleProperty({
  id: LAW,
  owns: ["src/trpc/part.ts"],
  law: {
    statement:
      "For every loading of the Artículo router, it loads and holds the requests of the screens, `copy` as a query and " +
      "the rest as mutations.",
    authority: "Decision by Jaime Resano (GitHub Jaime02), 2026-12-29: this law.",
    limits: "What each procedure takes and does is judged by other oracles.",
  },
  histories: ["the router"],
  model: () => PROCEDURES,
  driver: async (_history: string, observe: (checkpoint: string, value: unknown) => void) => {
    try {
      const { default: router } = await import("@/trpc/part");
      const procedures = Object.entries(router._def.procedures);
      observe("loaded", Object.fromEntries(procedures.map(([name, procedure]) => [name, procedure._def.type])));
    } catch (error) {
      observe("loaded", String(error));
    }
  },
  check: (_history: string, [observation]: ReadonlyArray<Observation>, expected: unknown) =>
    differs("loaded", LAW, observation.value, expected, "the router differs") ?? pass,
  calibrations: [
    {
      name: "a request missing",
      law: LAW,
      history: { enumerated: 0 },
      corrupt: (trace: ReadonlyArray<Observation>) => [{ ...trace[0], value: { copy: "query" } }],
    },
  ],
});
