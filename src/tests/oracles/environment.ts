// The environment the app's modules read as they load, with the folders of its files in a throwaway one
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const files = fs.mkdtempSync(path.join(os.tmpdir(), "resanorp-oracle-"));
process.env.VITE_ENV_NAME = "oracle";
for (const name of [
  "LOGS_PATH",
  "BLUEPRINT_ROOT_PATH",
  "DELIVERY_NOTE_ROOT_PATH",
  "INVOICE_ROOT_PATH",
  "MATERIAL_CERTIFICATE_ROOT_PATH",
  "SELL_ORDER_ROOT_PATH",
  "TAGS_ROOT_PATH",
]) {
  process.env[name] = path.join(files, name);
}
