import dayjs from "dayjs";

/** Naive local "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" (no zone), or "" when there is no date. */
export const dueAt = (date, time) => (!date ? "" : time ? `${date}T${time}` : date);

/** Timed: before this minute. Day-only: before today. */
export function isPastDue(date, time, now = dayjs()) {
  if (!date) return false;
  return time
    ? dayjs(`${date}T${time}`).isBefore(now.startOf("minute"))
    : date < now.format("YYYY-MM-DD");
}

const OPEN = 10 * 60;
const CLOSE = 20 * 60;
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * dueAt for the shop floor: a bare day would be due at midnight (overdue by morning), so it takes
 * now rounded up to the next half hour, kept within 10:00–20:00; today after 20:00 becomes
 * tomorrow at 11:00. The phone's quickWhen rule (walkInHelpers.ts).
 */
export function floorDue(date, time, now = dayjs()) {
  if (!date || time) return dueAt(date, time);
  const next = Math.floor((now.hour() * 60 + now.minute()) / 30) * 30 + 30;
  if (date === now.format("YYYY-MM-DD") && next > CLOSE) return `${now.add(1, "day").format("YYYY-MM-DD")}T11:00`;
  return `${date}T${hhmm(Math.min(Math.max(next, OPEN), CLOSE))}`;
}
