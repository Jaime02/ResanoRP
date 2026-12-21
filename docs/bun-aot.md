# Bun 1.5 and the AOT compiler

Measured on 2026-12-21: Bun 1.4.5 against Bun 1.5.0 with the normal runtime, against Bun 1.5.0 with the Nitro output
compiled by `bun compile` (the AOT compiler, which Bun's docs call experimental: <https://bun.com/docs/compiler/aot>).
Method and tools: `benchmark/README.md`.

## Verdict

AOT saves server memory and start time and costs image size. The pages' times did not change. The server is long-running
and the pages' data arrives through the browser's sync, so there is no strong reason to adopt it. The Bun 1.5 bump alone
changed nothing measurable.

## Results

|                                                                 | Bun 1.4.5    | Bun 1.5      | Bun 1.5 AOT  |
| --------------------------------------------------------------- | ------------ | ------------ | ------------ |
| Page data times (ten pages)                                     | within noise | within noise | within noise |
| Server process memory after the run                             | 218 MB       | 202 MB       | 116 MB       |
| Container memory after the run (includes Chromium for printing) | 262 MB       | 332 MB       | 104 MB       |
| Start until `/` answers (3 restarts each)                       | 1.07 s       | 1.21 s       | 0.33 s       |
| First byte of `/` through Caddy (10 requests each)              | 62 ms        | 59 ms        | 58 ms        |
| Image size                                                      | 2.93 GB      | 3.02 GB      | 3.39 GB      |

Targets: `base` (master `1a450c7`, Bun 1.4.5), `bun15` (`46155aa`, Bun 1.5.0), `aot` (`e490074`, Bun 1.5.0 compiled), on the
`bun15-aot` branch. The three stacks ran in one benchmark run, 5 loads per page and mode, on the same anonymized dump.
Every page showed the same row counts on all three. Other programs were using the machine, which moved absolute times
by up to 40% in earlier runs, so only a clear gap means anything. The biggest gaps (invoicing cold 3.0 s on `aot`
against 6.3 s, parts warm 2.4 s against 4.2 s) overlap in their min-max ranges and flip between cold, warm and
navigation loads.

## Building and running the AOT executable

```sh
bun compile .output/server/index.mjs --outfile server-aot --asset ./.output/public
```

- It is the last step of the production image on the `bun15-aot` branch, and takes ~20 s. `bun compile` type checks, and
  the Nitro output is JavaScript, which it does not check.
- `--asset` is needed because Nitro reads its static files from `../public` next to the server. Without it
  `/styles.css` and every other static file answer 404. The compiled executable keeps the folder layout under its own
  root, so `.output/server/index.mjs` and `.output/public` stay siblings.
- The build prints warnings for dynamic imports in Vite and Playwright, which the server bundles, and notes 100+
  regular expressions compiled at run time.
- The executable is 254 MB (Bun's own runtime is 159 MB). The image stays bigger than the normal one because
  `node_modules` is still in it, so the executable is on top.
- The benchmark overlay (`benchmark/compose.bench.yml`) runs `./server-aot` when the image has it, else
  `bun run .output/server/index.mjs`.
- `process.env.NODE_ENV` is fixed to `production` in the executable. `.env` and `bunfig.toml` are not read unless
  `--compile-autoload-dotenv` and `--compile-autoload-bunfig` are passed. `--target` only builds for the host platform.

## Moving to Bun 1.5

Four places pin the version: `docker/Dockerfile`, `docker/docker-compose.test.yml` and three lines of
`.github/workflows/test.yml` (branch `bun15`, commit `46155aa`). Breaking changes in Bun 1.5 that could matter here
(<https://bun.com/blog/bun-v1.5>):

- `Bun.serve()` and `bun build` default to production mode. The app is served by Nitro and built by Vite, so this
  should not matter.
- Native addons on Windows: Bun no longer uses libuv there, so addons that call libuv directly can crash the process.
  Not checked for this project's dependencies.
- `bun check` moved to TypeScript 7.1 and `bun test` changed Vitest handling. This project runs Vitest and Playwright
  through their own CLIs.

## Not checked

- Printing a tag (Playwright) inside the executable.
- The native Windows production server (only Docker on Linux was measured).
- The e2e tests and the oracles on Bun 1.5.
- Each server logged ~730 `Failed query` lines during the run. They come from the benchmark dump lacking newer tables
  (see Traps in `benchmark/README.md`) and are the same on all three.

## Raw data

Page loads (`benchmark/benchmark-load.ts`, 5 loads per page and mode; `data ms` is the median):

```text
┌─────┬──────────────────────┬────────────┬────────┬─────────┬───────────┬─────────────┬─────────┬──────────────┬────────────┐
│     │ page                 │ mode       │ target │ data ms │ min-max   │ hydrated ms │ sent KB │ page heap MB │ row counts │
├─────┼──────────────────────┼────────────┼────────┼─────────┼───────────┼─────────────┼─────────┼──────────────┼────────────┤
│   0 │ sell orders          │ cold       │ base   │ 2684    │ 1230-4246 │ 881         │ 8679    │ 76           │ 13022      │
│   1 │ sell orders          │ cold       │ bun15  │ 1651    │ 1447-4086 │ 475         │ 8679    │ 76           │ 13022      │
│   2 │ sell orders          │ cold       │ aot    │ 2615    │ 1688-3856 │ 619         │ 8679    │ 76           │ 13022      │
│   3 │ sell orders          │ warm       │ base   │ 1774    │ 1162-3683 │ 268         │ 6569    │ 76           │ 13022      │
│   4 │ sell orders          │ warm       │ bun15  │ 2628    │ 1157-3815 │ 347         │ 6570    │ 76           │ 13022      │
│   5 │ sell orders          │ warm       │ aot    │ 2236    │ 1159-3232 │ 218         │ 6568    │ 76           │ 13022      │
│   6 │ sell orders          │ navigation │ base   │ 1956    │ 1493-2865 │ -           │ 6564    │ 76           │ 13022      │
│   7 │ sell orders          │ navigation │ bun15  │ 2920    │ 1665-3397 │ -           │ 6560    │ 76           │ 13022      │
│   8 │ sell orders          │ navigation │ aot    │ 2724    │ 1949-3020 │ -           │ 6561    │ 76           │ 13022      │
│   9 │ delivery notes       │ cold       │ base   │ 2680    │ 2349-4283 │ 340         │ 8999    │ 128          │ 8342       │
│  10 │ delivery notes       │ cold       │ bun15  │ 2785    │ 2338-4400 │ 351         │ 8999    │ 128          │ 8342       │
│  11 │ delivery notes       │ cold       │ aot    │ 2706    │ 2204-3378 │ 333         │ 8997    │ 128          │ 8342       │
│  12 │ delivery notes       │ warm       │ base   │ 2411    │ 2108-4179 │ 185         │ 6885    │ 128          │ 8342       │
│  13 │ delivery notes       │ warm       │ bun15  │ 2283    │ 2174-3581 │ 276         │ 6884    │ 128          │ 8342       │
│  14 │ delivery notes       │ warm       │ aot    │ 2503    │ 2055-3132 │ 178         │ 6884    │ 128          │ 8342       │
│  15 │ delivery notes       │ navigation │ base   │ 633     │ 470-703   │ -           │ 4366    │ 124          │ 8342       │
│  16 │ delivery notes       │ navigation │ bun15  │ 621     │ 427-663   │ -           │ 4364    │ 124          │ 8342       │
│  17 │ delivery notes       │ navigation │ aot    │ 637     │ 521-689   │ -           │ 4365    │ 124          │ 8342       │
│  18 │ parts                │ cold       │ base   │ 2829    │ 2453-6225 │ 469         │ 8386    │ 142          │ 3647       │
│  19 │ parts                │ cold       │ bun15  │ 4523    │ 2550-6385 │ 735         │ 8386    │ 142          │ 3647       │
│  20 │ parts                │ cold       │ aot    │ 2638    │ 2401-5168 │ 363         │ 8386    │ 144          │ 3647       │
│  21 │ parts                │ warm       │ base   │ 4166    │ 2473-8213 │ 482         │ 6266    │ 142          │ 3647       │
│  22 │ parts                │ warm       │ bun15  │ 4210    │ 2334-5611 │ 457         │ 6266    │ 142          │ 3647       │
│  23 │ parts                │ warm       │ aot    │ 2385    │ 2292-4405 │ 352         │ 6264    │ 144          │ 3647       │
│  24 │ parts                │ navigation │ base   │ 794     │ 551-1173  │ -           │ 752     │ 130          │ 3647       │
│  25 │ parts                │ navigation │ bun15  │ 953     │ 731-1111  │ -           │ 751     │ 130          │ 3647       │
│  26 │ parts                │ navigation │ aot    │ 970     │ 750-1014  │ -           │ 752     │ 130          │ 3647       │
│  27 │ production orders    │ cold       │ base   │ 1710    │ 1599-2384 │ 367         │ 5020    │ 75           │ 0          │
│  28 │ production orders    │ cold       │ bun15  │ 1670    │ 1597-2022 │ 370         │ 5020    │ 75           │ 0          │
│  29 │ production orders    │ cold       │ aot    │ 1723    │ 1582-1903 │ 358         │ 5020    │ 75           │ 0          │
│  30 │ production orders    │ warm       │ base   │ 1471    │ 1456-2029 │ 214         │ 2859    │ 75           │ 0          │
│  31 │ production orders    │ warm       │ bun15  │ 1510    │ 1439-1945 │ 228         │ 2859    │ 75           │ 0          │
│  32 │ production orders    │ warm       │ aot    │ 1429    │ 1401-2144 │ 206         │ 2859    │ 75           │ 0          │
│  33 │ production orders    │ navigation │ base   │ 179     │ 126-293   │ -           │ 166     │ 127          │ 0          │
│  34 │ production orders    │ navigation │ bun15  │ 180     │ 176-295   │ -           │ 166     │ 127          │ 0          │
│  35 │ production orders    │ navigation │ aot    │ 221     │ 172-272   │ -           │ 166     │ 127          │ 0          │
│  36 │ invoicing            │ cold       │ base   │ 6334    │ 2622-6816 │ 762         │ 8064    │ 134          │ 4698       │
│  37 │ invoicing            │ cold       │ bun15  │ 6301    │ 2699-6559 │ 658         │ 8060    │ 134          │ 4698       │
│  38 │ invoicing            │ cold       │ aot    │ 3035    │ 2711-6987 │ 498         │ 8061    │ 134          │ 4698       │
│  39 │ invoicing            │ warm       │ base   │ 6117    │ 2433-6167 │ 425         │ 5994    │ 133          │ 4698       │
│  40 │ invoicing            │ warm       │ bun15  │ 6315    │ 2787-6494 │ 357         │ 5994    │ 133          │ 4698       │
│  41 │ invoicing            │ warm       │ aot    │ 5919    │ 2459-7537 │ 352         │ 5994    │ 134          │ 4698       │
│  42 │ invoicing            │ navigation │ base   │ 716     │ 554-879   │ -           │ 1575    │ 141          │ 4698       │
│  43 │ invoicing            │ navigation │ bun15  │ 830     │ 620-924   │ -           │ 1575    │ 142          │ 4698       │
│  44 │ invoicing            │ navigation │ aot    │ 837     │ 634-913   │ -           │ 1574    │ 141          │ 4698       │
│  45 │ treatment            │ cold       │ base   │ 1351    │ 1324-2582 │ 276         │ 4855    │ 95           │ 0          │
│  46 │ treatment            │ cold       │ bun15  │ 1390    │ 1336-2496 │ 280         │ 4854    │ 95           │ 0          │
│  47 │ treatment            │ cold       │ aot    │ 1375    │ 1354-1592 │ 273         │ 4854    │ 95           │ 0          │
│  48 │ treatment            │ warm       │ base   │ 1249    │ 1160-2643 │ 169         │ 2734    │ 95           │ 0          │
│  49 │ treatment            │ warm       │ bun15  │ 1292    │ 1229-1839 │ 173         │ 2734    │ 95           │ 0          │
│  50 │ treatment            │ warm       │ aot    │ 1294    │ 1221-1412 │ 157         │ 2734    │ 95           │ 0          │
│  51 │ treatment            │ navigation │ base   │ 74      │ 49-84     │ -           │ 20      │ 135          │ 0          │
│  52 │ treatment            │ navigation │ bun15  │ 73      │ 61-89     │ -           │ 19      │ 135          │ 0          │
│  53 │ treatment            │ navigation │ aot    │ 81      │ 61-89     │ -           │ 19      │ 135          │ 0          │
│  54 │ create delivery note │ cold       │ base   │ 2876    │ 2640-4888 │ 424         │ 9011    │ 135          │ 0,0,8342   │
│  55 │ create delivery note │ cold       │ bun15  │ 3237    │ 2480-5232 │ 342         │ 9009    │ 135          │ 0,0,8342   │
│  56 │ create delivery note │ cold       │ aot    │ 2601    │ 2449-6668 │ 342         │ 9010    │ 135          │ 0,0,8342   │
│  57 │ create delivery note │ warm       │ base   │ 2634    │ 2291-4458 │ 298         │ 6862    │ 135          │ 0,0,8342   │
│  58 │ create delivery note │ warm       │ bun15  │ 2557    │ 2306-4399 │ 246         │ 6862    │ 135          │ 0,0,8342   │
│  59 │ create delivery note │ warm       │ aot    │ 2573    │ 2283-4792 │ 304         │ 6861    │ 135          │ 0,0,8342   │
│  60 │ create delivery note │ navigation │ base   │ 1348    │ 951-1450  │ -           │ 45      │ 149          │ 0,0,8342   │
│  61 │ create delivery note │ navigation │ bun15  │ 1459    │ 1188-1509 │ -           │ 45      │ 149          │ 0,0,8342   │
│  62 │ create delivery note │ navigation │ aot    │ 1479    │ 1336-1519 │ -           │ 45      │ 149          │ 0,0,8342   │
│  63 │ sell order           │ cold       │ base   │ 1707    │ 1522-2176 │ 320         │ 5103    │ 90           │ 1          │
│  64 │ sell order           │ cold       │ bun15  │ 1623    │ 1514-1901 │ 321         │ 5102    │ 90           │ 1          │
│  65 │ sell order           │ cold       │ aot    │ 1758    │ 1572-1876 │ 329         │ 5101    │ 90           │ 1          │
│  66 │ sell order           │ warm       │ base   │ 1434    │ 1359-2059 │ 174         │ 2998    │ 90           │ 1          │
│  67 │ sell order           │ warm       │ bun15  │ 1559    │ 1297-1752 │ 184         │ 2998    │ 90           │ 1          │
│  68 │ sell order           │ warm       │ aot    │ 1456    │ 1340-1688 │ 184         │ 2998    │ 90           │ 1          │
│  69 │ sell order           │ navigation │ base   │ 188     │ 156-260   │ -           │ 5       │ 139          │ 1          │
│  70 │ sell order           │ navigation │ bun15  │ 250     │ 190-263   │ -           │ 5       │ 139          │ 1          │
│  71 │ sell order           │ navigation │ aot    │ 255     │ 193-271   │ -           │ 5       │ 139          │ 1          │
│  72 │ delivery note        │ cold       │ base   │ 2466    │ 2144-6251 │ 377         │ 6788    │ 121          │ 1          │
│  73 │ delivery note        │ cold       │ bun15  │ 2246    │ 2171-4814 │ 379         │ 6788    │ 121          │ 1          │
│  74 │ delivery note        │ cold       │ aot    │ 2233    │ 2171-4797 │ 367         │ 6788    │ 121          │ 1          │
│  75 │ delivery note        │ warm       │ base   │ 2213    │ 2078-4647 │ 289         │ 4688    │ 121          │ 1          │
│  76 │ delivery note        │ warm       │ bun15  │ 2250    │ 2008-5492 │ 321         │ 4688    │ 122          │ 1          │
│  77 │ delivery note        │ warm       │ aot    │ 2119    │ 2046-4547 │ 311         │ 4688    │ 121          │ 1          │
│  78 │ delivery note        │ navigation │ base   │ 100     │ 71-108    │ -           │ 14      │ 139          │ 1          │
│  79 │ delivery note        │ navigation │ bun15  │ 102     │ 85-112    │ -           │ 14      │ 139          │ 1          │
│  80 │ delivery note        │ navigation │ aot    │ 101     │ 80-118    │ -           │ 14      │ 139          │ 1          │
│  81 │ part                 │ cold       │ base   │ 2842    │ 2670-3472 │ 460         │ 7314    │ 137          │ 1          │
│  82 │ part                 │ cold       │ bun15  │ 2660    │ 2633-3632 │ 421         │ 7313    │ 137          │ 1          │
│  83 │ part                 │ cold       │ aot    │ 2807    │ 2641-3487 │ 406         │ 7313    │ 137          │ 1          │
│  84 │ part                 │ warm       │ base   │ 2688    │ 2512-3483 │ 237         │ 5192    │ 137          │ 1          │
│  85 │ part                 │ warm       │ bun15  │ 2618    │ 2481-3489 │ 240         │ 5190    │ 137          │ 1          │
│  86 │ part                 │ warm       │ aot    │ 2684    │ 2455-3659 │ 227         │ 5190    │ 137          │ 1          │
│  87 │ part                 │ navigation │ base   │ 78      │ 59-128    │ -           │ 4       │ 139          │ 1          │
│  88 │ part                 │ navigation │ bun15  │ 101     │ 78-103    │ -           │ 4       │ 139          │ 1          │
│  89 │ part                 │ navigation │ aot    │ 90      │ 69-112    │ -           │ 4       │ 139          │ 1          │
│  90 │ maintenance          │ cold       │ base   │ 536     │ 520-982   │ 344         │ 2256    │ 11           │ 140        │
│  91 │ maintenance          │ cold       │ bun15  │ 533     │ 502-890   │ 349         │ 2256    │ 11           │ 140        │
│  92 │ maintenance          │ cold       │ aot    │ 520     │ 494-862   │ 338         │ 2256    │ 11           │ 140        │
│  93 │ maintenance          │ warm       │ base   │ 417     │ 358-557   │ 203         │ 102     │ 11           │ 140        │
│  94 │ maintenance          │ warm       │ bun15  │ 534     │ 364-638   │ 298         │ 102     │ 11           │ 140        │
│  95 │ maintenance          │ warm       │ aot    │ 504     │ 359-588   │ 323         │ 102     │ 11           │ 140        │
│  96 │ maintenance          │ navigation │ base   │ 61      │ 43-97     │ -           │ 84      │ 139          │ 140        │
│  97 │ maintenance          │ navigation │ bun15  │ 92      │ 74-99     │ -           │ 84      │ 139          │ 140        │
│  98 │ maintenance          │ navigation │ aot    │ 79      │ 68-99     │ -           │ 84      │ 139          │ 140        │
│  99 │ price calculator     │ cold       │ base   │ 106     │ 97-130    │ 527         │ 2518    │ 19           │ 0          │
│ 100 │ price calculator     │ cold       │ bun15  │ 98      │ 97-120    │ 529         │ 2518    │ 19           │ 0          │
│ 101 │ price calculator     │ cold       │ aot    │ 80      │ 69-109    │ 525         │ 2516    │ 18           │ 0          │
│ 102 │ price calculator     │ warm       │ base   │ 75      │ 70-157    │ 245         │ 476     │ 19           │ 0          │
│ 103 │ price calculator     │ warm       │ bun15  │ 80      │ 71-165    │ 254         │ 476     │ 19           │ 0          │
│ 104 │ price calculator     │ warm       │ aot    │ 76      │ 64-149    │ 265         │ 476     │ 19           │ 0          │
│ 105 │ price calculator     │ navigation │ base   │ 66      │ 63-83     │ -           │ 5       │ 139          │ 0          │
│ 106 │ price calculator     │ navigation │ bun15  │ 78      │ 60-91     │ -           │ 5       │ 139          │ 0          │
│ 107 │ price calculator     │ navigation │ aot    │ 72      │ 61-85     │ -           │ 5       │ 139          │ 0          │
│ 108 │ production panel     │ cold       │ base   │ 4447    │ 4221-4648 │ 642         │ 7129    │ 90           │ form 312   │
│ 109 │ production panel     │ cold       │ bun15  │ 4428    │ 4105-4598 │ 649         │ 7133    │ 90           │ form 312   │
│ 110 │ production panel     │ cold       │ aot    │ 4163    │ 4071-4500 │ 580         │ 7133    │ 90           │ form 312   │
│ 111 │ production panel     │ warm       │ base   │ 4176    │ 3959-4503 │ 359         │ 4319    │ 90           │ form 312   │
│ 112 │ production panel     │ warm       │ bun15  │ 4245    │ 3895-4436 │ 341         │ 4319    │ 90           │ form 312   │
│ 113 │ production panel     │ warm       │ aot    │ 3857    │ 3657-4059 │ 329         │ 4319    │ 90           │ form 312   │
└─────┴──────────────────────┴────────────┴────────┴─────────┴───────────┴─────────────┴─────────┴──────────────┴────────────┘
```

Server side, copied from the console:

```text
Image size (docker image inspect):
  base 2930377905 bytes, bun15 3022173159, aot 3389558755 (server-aot is 253803344 bytes of it; .output is 23 MB)

Resident memory of the server process after the benchmark run (ps rss, KB):
  base 218120, bun15 201812, aot 115592
Container memory after the run (docker stats, includes Chromium for printing):
  base 262.3 MiB, bun15 331.7 MiB, aot 103.5 MiB

Start until / answers 200 (docker restart, 3 rounds interleaved), ms:
  base 1213
  bun15 985
  aot 239
  base 982
  bun15 1558
  aot 385
  base 1013
  bun15 1091
  aot 377

Time to first byte of / through Caddy (curl time_starttransfer, 10 requests each interleaved), s:
  base 0.073767
  bun15 0.063851
  aot 0.056806
  base 0.062356
  bun15 0.054055
  aot 0.056492
  base 0.057005
  bun15 0.060962
  aot 0.063306
  base 0.062808
  bun15 0.060675
  aot 0.059583
  base 0.055518
  bun15 0.056814
  aot 0.055318
  base 0.065804
  bun15 0.061443
  aot 0.058189
  base 0.063502
  bun15 0.055126
  aot 0.060243
  base 0.063441
  bun15 0.056091
  aot 0.059595
  base 0.059156
  bun15 0.057851
  aot 0.056283
  base 0.061156
  bun15 0.062740
  aot 0.057571
```
