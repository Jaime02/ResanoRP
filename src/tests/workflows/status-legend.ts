import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { STATUS_LABEL } from "@/messages/common";
import { getPopoverContent } from "@/tests/utils/components/popover";
import { getTableHeaderCells } from "@/tests/utils/components/table";
import type { TStatusDisplay } from "@/types";

export async function workflowExpectStatusLegend<TStatus extends string>(
  page: Page,
  table: Locator,
  statuses: Array<TStatus>,
  getDisplay: (status: TStatus) => TStatusDisplay,
) {
  await getTableHeaderCells(table).getByRole("button", { name: STATUS_LABEL, exact: true }).hover();
  await expect(getPopoverContent(page).getByRole("listitem")).toHaveText(
    statuses.map((status) => {
      const { statusText, tooltipDescription } = getDisplay(status);
      return `${statusText}: ${tooltipDescription}`;
    }),
  );
}
