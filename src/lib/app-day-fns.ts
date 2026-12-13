import { createServerFn } from "@tanstack/react-start";

import { startOfAppDay } from "@/lib/dates";

// The server's clock stamps the rows, so its day is the one they are filtered by, and the browser's clock may be on
// another day. Sent as milliseconds, as a Date the browser makes under the test clock is not the global one
export const getServerAppDayFn = createServerFn().handler(() => startOfAppDay(new Date()).getTime());
