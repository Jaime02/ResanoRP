import type { Locator, Page } from "@playwright/test";

const PINCH_STEPS = 5;

// Playwright's touchscreen only taps, so the two fingers go through the browser's own touch input
export async function workflowPinch(page: Page, target: Locator, fromDistance: number, toDistance: number) {
  const box = await target.boundingBox();
  if (!box) {
    throw new Error("Pinch target is not visible");
  }
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  const getTouchPoints = (distance: number) => [
    { x: centerX - distance / 2, y: centerY, id: 0 },
    { x: centerX + distance / 2, y: centerY, id: 1 },
  ];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: getTouchPoints(fromDistance) });
  for (let step = 1; step <= PINCH_STEPS; step++) {
    const distance = fromDistance + ((toDistance - fromDistance) * step) / PINCH_STEPS;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: getTouchPoints(distance) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}
