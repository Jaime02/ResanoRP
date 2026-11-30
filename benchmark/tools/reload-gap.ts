// bun --env-file=<env> reload-gap.ts <baseURL> <path> <runs> [out dir for .cpuprofile files]
// Times a first load against reloads in the same tab (goto the same URL as benchmark-load.ts's warm mode, and
// page.reload) and a new tab in the same profile, with the sync stream's chunks as the network and the page saw them.
// CHROME_ARGS="--a --b" passes flags to Chromium, MODES picks the modes, SETTLE_MS the wait after each load, and
// POWERSYNC_CONTAINER adds the service's timing from its logs. With an out dir, every load is CPU profiled.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

import { chromium } from "@playwright/test";
import type { CDPSession, Page } from "@playwright/test";

import { AppContextStorage, UserMode } from "@/contexts/app-context";
import { ADMIN_SESSION_COOKIE_NAME, getAdminSessionToken } from "@/lib/admin-session";

const [baseURL, path, runsArgument = "5", outDir] = process.argv.slice(2);
const runs = Number(runsArgument);
if (outDir !== undefined) mkdirSync(outDir, { recursive: true });
const args = (process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean);
const browser = await chromium.launch({ args });

type TWindow = { clientId?: string; shownAt?: number; streamChunks: Array<[at: number, bytes: number]>; streamStart?: number; streamHeaders?: number };
type TSample = Record<string, number>;

async function newContext() {
  const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  await context.addCookies([
    AppContextStorage.testCookie(baseURL, UserMode.Admin),
    { httpOnly: true, name: ADMIN_SESSION_COOKIE_NAME, sameSite: "Lax", secure: true, url: baseURL, value: getAdminSessionToken(process.env.ADMIN_PASSWORD!)! },
  ]);
  await context.addInitScript(() => {
    const state = window as unknown as TWindow;
    state.streamChunks = [];
    const originalFetch = window.fetch;
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes("/sync/stream")) return originalFetch(input, init);
      state.streamStart ??= performance.now();
      state.clientId ??= (JSON.parse(String(init?.body)) as { client_id: string }).client_id;
      const response = await originalFetch(input, init);
      state.streamHeaders ??= performance.now();
      const chunks = state.streamChunks;
      const body = response.body!.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            chunks.push([performance.now(), chunk.byteLength]);
            controller.enqueue(chunk);
          },
        }),
      );
      return new Response(body, { headers: response.headers, status: response.status, statusText: response.statusText });
    };
    const check = () => {
      if (
        document.querySelector("table[data-row-count]") !== null &&
        document.querySelector(":not([inert]) > table [data-testid='tr-skeleton']") === null
      ) {
        state.shownAt = performance.now();
        return;
      }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
  return context;
}

type TProfileNode = { id: number; callFrame: { functionName: string; url: string; lineNumber: number } };
function summarize(profile: { nodes: Array<TProfileNode>; samples: Array<number>; timeDeltas: Array<number> }) {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const byFile = new Map<string, number>();
  profile.samples.forEach((id, index) => {
    const { url, functionName } = nodes.get(id)!.callFrame;
    const file = url === "" ? functionName : url.split("/").at(-1)!.split("?")[0]!;
    byFile.set(file, (byFile.get(file) ?? 0) + (profile.timeDeltas[index] ?? 0) / 1000);
  });
  return byFile;
}

async function load(page: Page, cdp: CDPSession, mode: string, go: () => Promise<unknown>, run: number) {
  const network: { start?: number; doc?: number; first?: number; last?: number; bytes: number; id?: string; protocol?: string } = { bytes: 0 };
  const onRequest = (event: { requestId: string; timestamp: number; type?: string; request: { url: string } }) => {
    if (event.type === "Document") network.doc = event.timestamp;
    if (event.request.url.includes("/sync/stream") && network.id === undefined) {
      network.id = event.requestId;
      network.start = event.timestamp;
    }
  };
  const onData = (event: { requestId: string; timestamp: number; encodedDataLength: number }) => {
    if (event.requestId !== network.id) return;
    network.first ??= event.timestamp;
    network.last = event.timestamp;
    network.bytes += event.encodedDataLength;
  };
  cdp.on("Network.requestWillBeSent", onRequest);
  cdp.on("Network.dataReceived", onData);
  const onResponse = (event: { requestId: string; response: { protocol?: string } }) => {
    if (event.requestId === network.id) network.protocol = event.response.protocol;
  };
  cdp.on("Network.responseReceived", onResponse);
  if (outDir !== undefined) await cdp.send("Profiler.start");
  await go();
  await page.waitForFunction(() => (window as unknown as TWindow).shownAt !== undefined, undefined, { timeout: 60_000 });
  const [clientId, sample] = await page.evaluate(() => {
    const { clientId, shownAt, streamChunks, streamStart, streamHeaders } = window as unknown as TWindow;
    const sample: TSample = {
      shown: shownAt!,
      jsStart: streamStart ?? Number.NaN,
      jsHeaders: streamHeaders ?? Number.NaN,
      jsFirst: streamChunks[0]?.[0] ?? Number.NaN,
      jsLast: streamChunks.at(-1)?.[0] ?? Number.NaN,
      chunks: streamChunks.length,
    };
    return [clientId ?? "", sample] as const;
  });
  cdp.off("Network.requestWillBeSent", onRequest);
  cdp.off("Network.dataReceived", onData);
  cdp.off("Network.responseReceived", onResponse);
  const fromDoc = (t?: number) => (t === undefined || network.doc === undefined ? Number.NaN : (t - network.doc) * 1000);
  Object.assign(sample, { netStart: fromDoc(network.start), netFirst: fromDoc(network.first), netLast: fromDoc(network.last), KB: network.bytes / 1024, "h3 is 3": network.protocol === "h3" ? 3 : network.protocol === "h2" ? 2 : 0 });
  if (outDir !== undefined) {
    const { profile } = await cdp.send("Profiler.stop");
    writeFileSync(`${outDir}/${mode}-${run}.cpuprofile`, JSON.stringify(profile));
    for (const [file, ms] of summarize(profile)) sample[`cpu ${file}`] = ms;
  }
  clientIds.set(sample, clientId);
  // As long as benchmark-load.ts waits for the tables to stay unchanged
  await page.waitForTimeout(Number(process.env.SETTLE_MS ?? 1_500));
  return sample;
}

async function attach(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  if (outDir !== undefined) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
  }
  return cdp;
}

const clientIds = new Map<TSample, string>();
const samples = new Map<string, Array<TSample>>();
const add = (mode: string, sample: TSample) => samples.set(mode, [...(samples.get(mode) ?? []), sample]);
const modes = (process.env.MODES ?? "first,reload,f5,newtab,crosssite").split(",");

for (let run = 0; run < runs; run++) {
  const context = await newContext();
  const page = await context.newPage();
  const cdp = await attach(page);
  // CLOSE_REST_MS: every other first load waits this long after the previous context closed, to compare both
  const rested = process.env.CLOSE_REST_MS !== undefined && run % 2 === 1;
  if (rested) await new Promise((resolve) => setTimeout(resolve, Number(process.env.CLOSE_REST_MS)));
  const first = rested ? "first rested" : "first";
  add(first, await load(page, cdp, first, () => page.goto(path, { waitUntil: "commit" }), run));
  if (modes.includes("reload")) add("reload", await load(page, cdp, "reload", () => page.goto(path, { waitUntil: "commit" }), run));
  if (modes.includes("f5")) add("f5", await load(page, cdp, "f5", () => page.reload({ waitUntil: "commit" }), run));
  if (modes.includes("crosssite")) {
    // A data: URL is another site, so the next load cannot reuse the tab's renderer process
    await page.goto("data:text/html,hop");
    const hopCdp = await attach(page);
    add("crosssite", await load(page, hopCdp, "crosssite", () => page.goto(path, { waitUntil: "commit" }), run));
  }
  if (modes.includes("newtab")) {
    const tab = await context.newPage();
    add("newtab", await load(tab, await attach(tab), "newtab", () => tab.goto(path, { waitUntil: "commit" }), run));
  }
  await context.close();
}
await browser.close();

// The service's own timing of each load's first checkpoint and of the checkpoint the client requests after it
const powerSync = process.env.POWERSYNC_CONTAINER;
if (powerSync !== undefined) {
  const logs = execFileSync("docker", ["logs", "--since", "30m", powerSync], { encoding: "utf8", maxBuffer: 2 ** 28, stdio: ["ignore", "pipe", "pipe"] });
  type TLine = { message: string; client_id?: string; timestamp: string; ms?: { bucket_data: number; sending: number } };
  const byClient = new Map<string, { start: number; checkpoints: Array<TLine & { at: number }> }>();
  for (const text of logs.split("\n")) {
    if (!text.startsWith("{")) continue;
    const line = JSON.parse(text) as TLine;
    if (line.client_id === undefined) continue;
    const at = Date.parse(line.timestamp);
    if (line.message === "Sync stream started") byClient.set(line.client_id, { start: at, checkpoints: [] });
    else if (line.message.startsWith("checkpoint_complete")) byClient.get(line.client_id)?.checkpoints.push({ ...line, at });
  }
  for (const [sample, clientId] of clientIds) {
    const stream = byClient.get(clientId);
    const [first, write] = stream?.checkpoints ?? [];
    if (stream === undefined || first === undefined) continue;
    Object.assign(sample, {
      "svc first checkpoint": first.at - stream.start,
      "svc bucket_data": first.ms!.bucket_data,
      "svc sending": first.ms!.sending,
      "svc write checkpoint": write === undefined ? Number.NaN : write.at - stream.start,
    });
  }
}

const median = (values: Array<number>) => {
  const sorted = values.filter((value) => !Number.isNaN(value)).sort((a, b) => a - b);
  return sorted.length === 0 ? Number.NaN : sorted[Math.floor(sorted.length / 2)]!;
};
const keys = [...new Set([...samples.values()].flat().flatMap((sample) => Object.keys(sample)))];
const cpuKeys = keys.filter((key) => key.startsWith("cpu "));
const totalCpu = (key: string) => median(samples.get("first")!.map((sample) => sample[key] ?? 0));
const shownKeys = [...keys.filter((key) => !key.startsWith("cpu ")), ...cpuKeys.sort((a, b) => totalCpu(b) - totalCpu(a)).slice(0, 25)];
const columns = [...samples.keys()];
console.log(`medians of ${runs}, ms from the navigation start${args.length > 0 ? `, ${args.join(" ")}` : ""}`);
console.log(["".padEnd(40), ...columns.map((mode) => mode.padStart(10))].join(""));
for (const key of shownKeys) {
  console.log([key.slice(0, 40).padEnd(40), ...columns.map((mode) => median(samples.get(mode)!.map((sample) => sample[key] ?? 0)).toFixed(0).padStart(10))].join(""));
}
