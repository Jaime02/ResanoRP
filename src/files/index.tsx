import fs from "node:fs";
import path from "node:path";

import { chromium } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { renderToString } from "react-dom/server";

import { traceStep, traceStepSince } from "@/files/printer/common";
import { cn } from "@/lib/utils";

const stylesPath = path.join(process.cwd(), "public", "styles.css");

const BROWSER_TIMEOUT_MS = 30_000;

let browserPromise: Promise<Browser> | undefined;

async function getBrowser() {
  browserPromise ??= chromium.launch({ timeout: BROWSER_TIMEOUT_MS }).catch((error: unknown) => {
    browserPromise = undefined;
    throw error;
  });

  const browser = await browserPromise;
  if (!browser.isConnected()) {
    browserPromise = undefined;
    return getBrowser();
  }
  return browser;
}

// page.pdf takes no timeout, and a render that hangs would hold every render queued after it
const RENDER_TIMEOUT_MS = 2 * BROWSER_TIMEOUT_MS;
// Bounds what the page keeps from one document to the next, for one slow first PDF every so many
const RENDERS_PER_PAGE = 200;

let pagePromise: Promise<Page> | undefined;
let rendersOnPage = 0;

// A new page lays out its first PDF about ten times slower than one that already rendered some, so every PDF is
// rendered on the same page
async function getPage(): Promise<Page> {
  pagePromise ??= getBrowser()
    .then(async (browser) => {
      const page = await browser.newPage();
      page.setDefaultTimeout(BROWSER_TIMEOUT_MS);
      await page.emulateMedia({ media: "print" });
      rendersOnPage = 0;
      return page;
    })
    .catch((error: unknown) => {
      pagePromise = undefined;
      throw error;
    });

  const page = await pagePromise;
  if (page.isClosed() || page.context().browser()?.isConnected() !== true) {
    pagePromise = undefined;
    return getPage();
  }
  return page;
}

// The first print after a start would otherwise wait for Chromium to launch. A launch that fails here fails again, and
// is reported, on the first print
export function prelaunchPdfBrowser() {
  getPage().catch(() => undefined);
}

let renderQueue: Promise<unknown> = Promise.resolve();

// The page holds one document at a time, so the renders take turns
async function queueRender<T>(render: (page: Page) => Promise<T>) {
  const queuedAt = Date.now();
  const job = renderQueue.then(async () => {
    traceStepSince("wait for the renders before it", queuedAt);
    const page = await traceStep("get page", getPage);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const rendering = render(page);
    // After a timeout the page is closed under it, and its rejection then is expected
    rendering.catch(() => undefined);
    try {
      return await Promise.race([
        rendering,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("The PDF did not render in time")), RENDER_TIMEOUT_MS);
        }),
      ]);
    } catch (error) {
      // A render that failed may leave the page stuck, so the next one gets a new page
      pagePromise = undefined;
      await page.close().catch(() => undefined);
      throw error;
    } finally {
      clearTimeout(timeout);
      rendersOnPage++;
      if (rendersOnPage >= RENDERS_PER_PAGE && !page.isClosed()) {
        pagePromise = undefined;
        await page.close().catch(() => undefined);
      }
    }
  });
  renderQueue = job.catch(() => undefined);
  return job;
}

export async function closePdfBrowser() {
  const promise = browserPromise;
  if (promise === undefined) return;
  browserPromise = undefined;
  pagePromise = undefined;
  await (await promise).close();
}

// Nowrap cells make the table's minimum width the sum of every column's longest value, which can
// exceed the page and push the table past its border. Letting cells break anywhere lowers that
// minimum to the page width, so columns keep their natural width until space runs out.
export const WRAPPING_CELL_CLASS_NAME = "text-wrap wrap-anywhere";

function getCssContent() {
  return fs.readFileSync(stylesPath, "utf8");
}

const IMAGE_MIME_TYPES: Partial<Record<string, string>> = {
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

const publicImageDataUris = new Map<string, string>();

export function getPublicImageDataUri(fileName: string) {
  const cached = publicImageDataUris.get(fileName);
  if (cached !== undefined) return cached;

  const mimeType = IMAGE_MIME_TYPES[path.extname(fileName).toLowerCase()];
  if (mimeType === undefined) throw new Error(`Unsupported image type: ${fileName}`);

  const base64 = fs.readFileSync(path.join(process.cwd(), "public", fileName)).toString("base64");
  const dataUri = `data:${mimeType};base64,${base64}`;
  publicImageDataUris.set(fileName, dataUri);
  return dataUri;
}

function DocumentLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <head>
        <meta charSet="UTF-8" />
        <style dangerouslySetInnerHTML={{ __html: getCssContent() }} />
      </head>
      <body>{children}</body>
    </html>
  );
}

function fitFontSize(value: string | number, maxPt: number, idealChars: number, minPt: number) {
  const length = String(value).length;
  if (length <= idealChars) return maxPt;
  return Math.max(minPt, maxPt * (idealChars / length));
}

interface AutoFitTextProps {
  value: string | number;
  maxPt: number;
  idealChars: number;
  minPt: number;
  wrap?: boolean;
  maxLines?: number;
  className?: string;
  // Rendered in place of the value, which still sizes the text
  children?: React.ReactNode;
}

export function AutoFitText({
  value,
  maxPt,
  idealChars,
  minPt,
  wrap = true,
  maxLines,
  className,
  children,
}: AutoFitTextProps) {
  const fontSize = fitFontSize(value, maxPt, idealChars, minPt);
  return (
    <span
      className={cn("max-w-full shrink-0 overflow-hidden", wrap ? "wrap-break-word" : "whitespace-nowrap", className)}
      style={{ fontSize: `${fontSize}pt`, hyphens: wrap ? "auto" : undefined, textWrap: wrap ? "balance" : undefined }}
    >
      {wrap && maxLines !== undefined ? (
        // Chrome blockifies a line-clamped flex item and then skips the ellipsis, so the clamp lives on an inner element
        <span
          className="overflow-hidden"
          style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: maxLines }}
        >
          {children ?? value}
        </span>
      ) : (
        (children ?? value)
      )}
    </span>
  );
}

type RenderPdfSize =
  | { width: string; height: string; format?: never; landscape?: never }
  | { format: "A4" | "Letter"; landscape?: boolean; width?: never; height?: never };

type RenderPdfProps = RenderPdfSize & {
  document: React.ReactNode;
  path?: string;
  margin?: string;
  saveHtml?: boolean;
};

export async function renderPdf({
  document,
  path,
  width,
  height,
  margin = "0",
  saveHtml = false,
  format,
  landscape,
}: RenderPdfProps) {
  const html = `<!doctype html>${renderToString(<DocumentLayout>{document}</DocumentLayout>)}`;

  if (saveHtml && path !== undefined) {
    fs.writeFileSync(path.replace(/\.pdf$/, ".html"), html);
  }

  return queueRender(async (page) => {
    await traceStep("set content", async () => page.setContent(html, { waitUntil: "domcontentloaded" }));
    return traceStep("pdf", async () =>
      page.pdf({
        format,
        height,
        landscape,
        margin: { bottom: margin, left: margin, right: margin, top: margin },
        path,
        printBackground: true,
        width,
      }),
    );
  });
}
