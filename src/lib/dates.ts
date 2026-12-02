import { tz } from "@date-fns/tz";
import {
  addDays,
  differenceInCalendarWeeks,
  eachMonthOfInterval,
  endOfDay,
  format,
  isSameDay,
  startOfDay,
  startOfMonth,
} from "date-fns";

// The business works in Spain, so a day is a day there wherever the code runs: the server runs in UTC
export const APP_TIME_ZONE = "Europe/Madrid";
const inAppTimeZone = { in: tz(APP_TIME_ZONE) };

// date-fns returns its time zone aware dates, whose toISOString keeps the offset, so they are turned into plain ones
export function startOfAppDay(date: Date): Date {
  return new Date(startOfDay(date, inAppTimeZone));
}

export function endOfAppDay(date: Date): Date {
  return new Date(endOfDay(date, inAppTimeZone));
}

export function startOfAppMonth(date: Date): Date {
  return new Date(startOfMonth(date, inAppTimeZone));
}

export function addAppDays(date: Date, amount: number): Date {
  return new Date(addDays(date, amount, inAppTimeZone));
}

export function isSameAppDay(date: Date, otherDate: Date): boolean {
  return isSameDay(date, otherDate, inAppTimeZone);
}

export function formatAppDate(date: Date, pattern: string): string {
  return format(date, pattern, inAppTimeZone);
}

// The first instant of every month from the one of start to the one of end. date-fns lists a reversed interval backwards
export function eachAppMonth(start: Date, end: Date): Array<Date> {
  return start > end ? [] : eachMonthOfInterval({ start, end }, inAppTimeZone);
}

// Weeks start on Monday in Spain
export function differenceInAppCalendarWeeks(laterDate: Date, earlierDate: Date): number {
  return differenceInCalendarWeeks(laterDate, earlierDate, { ...inAppTimeZone, weekStartsOn: 1 });
}
