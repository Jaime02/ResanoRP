import type { FileChooser, Locator, Page } from "@playwright/test";

import { BUTTON_UPLOAD_FILE_TEST_ID, INPUT_VISIBLE_TEST_ID } from "@/lib/test-ids";
import { recordPickedFiles } from "@/tests/utils/audit-log";

export type TPickedFiles = Parameters<FileChooser["setFiles"]>[0];
type TFilePayload = Exclude<TPickedFiles, string | ReadonlyArray<unknown>>;

export async function setInputFiles(
  page: Page,
  input: Locator,
  filePath: TPickedFiles,
  openFileChooser: () => Promise<void> = async () => input.getByTestId(BUTTON_UPLOAD_FILE_TEST_ID).click(),
) {
  const fileChooserPromise = page.waitForEvent("filechooser");
  await openFileChooser();
  const fileChooser = await fileChooserPromise;
  await recordPickedFiles(page.context(), filePath);
  await fileChooser.setFiles(filePath);
}

// Playwright cannot drag a file from outside the page, so the drop event carries it as the browser would
export async function dropFile(page: Page, input: Locator, file: TFilePayload) {
  await recordPickedFiles(page.context(), file);
  const dataTransfer = await page.evaluateHandle(
    ({ bytes, mimeType, name }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], name, { type: mimeType }));
      return transfer;
    },
    { bytes: [...file.buffer], mimeType: file.mimeType, name: file.name },
  );
  await input.getByTestId(INPUT_VISIBLE_TEST_ID).dispatchEvent("drop", { dataTransfer });
}
