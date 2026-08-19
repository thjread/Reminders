// Repeating schedules.
//
// A repeat is not a todo. It is a schedule that lives in its own list, and the
// server materialises an ordinary todo from it each time an occurrence falls
// due - never ahead of time, which is why repeats don't show up under
// Upcoming. Completing one of those todos does nothing special; the next one
// arrives when the schedule says so.
//
// The stepping below mirrors Backend/reminders-server/src/schedule.rs. The
// server is authoritative - it is the one that actually creates the todos -
// and this copy exists so the Repeating list can say when the next one is due
// without a round trip.

export type RepeatUnit = "day" | "week" | "month" | "year";

export interface Repeat {
    title: string;
    every_n: number;
    every_unit: RepeatUnit;
    // comma separated, 0 = Sunday; only meaningful when every_unit is "week".
    // Kept as the server's own string so hashing needs no conversion.
    weekdays?: string;
    time_of_day: number; // minutes since midnight, in timezone
    timezone: string; // IANA name
    start_date: string; // "YYYY-MM-DD"
    create_time: Date;
}

export interface RepeatMap { [id: string]: Repeat; }

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                     "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS_MON_FRI = "1,2,3,4,5";
const WEEKENDS = "0,6";

export const UNITS: RepeatUnit[] = ["day", "week", "month", "year"];

export function weekdaysOf(repeat: { weekdays?: string; every_unit: RepeatUnit }): number[] {
    if (repeat.every_unit !== "week" || !repeat.weekdays) {
        return [];
    }
    return repeat.weekdays.split(",")
        .map((d) => parseInt(d, 10))
        .filter((d) => d >= 0 && d <= 6)
        .sort((a, b) => a - b);
}

export function encodeWeekdays(days: number[]): string | undefined {
    const unique = Array.from(new Set(days)).filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
    return unique.length > 0 ? unique.join(",") : undefined;
}

export function localTimezone(): string {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
        return "UTC";
    }
}

/* Times of day. Entered as text like the rest of the app, but a time of day
   is a small enough thing to parse here rather than reaching for Sugar. */

export function parseTimeOfDay(text: string): number | null {
    const s = text.toLowerCase().trim().replace(/\./g, ":");
    if (s === "") {
        return null;
    }
    if (s === "noon" || s === "midday") {
        return 12*60;
    }
    if (s === "midnight") {
        return 0;
    }
    const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(s);
    if (!match) {
        return null;
    }
    let hours = parseInt(match[1], 10);
    const minutes = match[2] === undefined ? 0 : parseInt(match[2], 10);
    const meridiem = match[3];
    if (minutes > 59) {
        return null;
    }
    if (meridiem) {
        if (hours < 1 || hours > 12) {
            return null;
        }
        if (hours === 12) {
            hours = 0;
        }
        if (meridiem === "pm") {
            hours += 12;
        }
    } else if (hours > 23) {
        return null;
    }
    return hours*60 + minutes;
}

export function formatTimeOfDay(minutes: number): string {
    const h24 = Math.floor(minutes/60);
    const m = minutes % 60;
    const meridiem = h24 < 12 ? "am" : "pm";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(m).padStart(2, "0")}${meridiem}`;
}

/* Dates. start_date is a plain local calendar day, kept as a string so that it
   can't drift through a timezone on its way to the server and back. */

export function dateToISO(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-` +
        `${String(d.getDate()).padStart(2, "0")}`;
}

export function isoToDate(iso: string): Date {
    const [y, m, d] = iso.split("-").map((p) => parseInt(p, 10));
    return new Date(y, (m || 1) - 1, d || 1);
}

/* Describing a schedule in words. */

export function describeRepeat(repeat: Repeat): string {
    return `${describeRhythm(repeat)} at ${formatTimeOfDay(repeat.time_of_day)}`;
}

// the rhythm without the time of day, for places that show the time separately
export function describeRhythm(repeat: Repeat): string {
    const n = repeat.every_n;
    const plural = (unit: string) => n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
    switch (repeat.every_unit) {
        case "week": {
            if (repeat.weekdays) {
                if (n === 1 && repeat.weekdays === WEEKDAYS_MON_FRI) {
                    return "Every weekday";
                }
                if (n === 1 && repeat.weekdays === WEEKENDS) {
                    return "Every weekend";
                }
                const days = weekdaysOf(repeat).map((d) => WEEKDAY_SHORT[d]).join(", ");
                return `${plural("week")} on ${days}`;
            }
            return `${plural("week")} on ${WEEKDAY_SHORT[isoToDate(repeat.start_date).getDay()]}`;
        }
        case "month":
            return `${plural("month")} on the ${ordinal(isoToDate(repeat.start_date).getDate())}`;
        case "year": {
            const start = isoToDate(repeat.start_date);
            return `${plural("year")} on ${start.getDate()} ${MONTH_SHORT[start.getMonth()]}`;
        }
        default:
            return plural("day");
    }
}

function ordinal(n: number): string {
    const suffix = (n % 100 >= 11 && n % 100 <= 13) ? "th" :
        ["th", "st", "nd", "rd"][n % 10] || "th";
    return `${n}${suffix}`;
}

/* When the schedule next falls due.
   Mirrors Schedule::dates_at / index_at in schedule.rs. Stepping happens on
   local calendar days, so a schedule set for 5pm stays at 5pm across a
   daylight saving change. The days are read in this browser's zone rather
   than the schedule's own, which only differs if the schedule was set up on a
   device elsewhere - the server always uses the stored zone. */

const MAX_STEPS = 400;

function addDays(d: Date, n: number) {
    const r = new Date(d.getTime());
    r.setDate(r.getDate() + n);
    return r;
}

// keeps the day of the month where it can, clamping to the end of shorter
// months so a monthly schedule on the 31st doesn't skip February
function addMonths(d: Date, n: number) {
    const day = d.getDate();
    const r = new Date(d.getTime());
    r.setDate(1);
    r.setMonth(r.getMonth() + n);
    const daysInMonth = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
    r.setDate(Math.min(day, daysInMonth));
    return r;
}

function monthsBetween(from: Date, to: Date) {
    return (to.getFullYear() - from.getFullYear())*12 + (to.getMonth() - from.getMonth());
}

function atTime(day: Date, minutes: number) {
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(),
                    Math.floor(minutes/60), minutes % 60, 0, 0);
}

// the days produced by the index'th turn of the schedule
function datesAt(repeat: Repeat, start: Date, index: number): Date[] {
    switch (repeat.every_unit) {
        case "day":
            return [addDays(start, index*repeat.every_n)];
        case "week": {
            const days = weekdaysOf(repeat);
            if (days.length === 0) {
                return [addDays(start, index*repeat.every_n*7)];
            }
            // the schedule's weeks run from the Sunday of the start week,
            // every_n weeks apart; within each, the selected days
            const weekStart = addDays(start, -start.getDay() + index*repeat.every_n*7);
            return days.map((d) => addDays(weekStart, d));
        }
        case "month":
            return [addMonths(start, index*repeat.every_n)];
        case "year":
            return [addMonths(start, index*repeat.every_n*12)];
    }
}

function indexAt(repeat: Repeat, start: Date, from: Date): number {
    const days = Math.floor((from.getTime() - start.getTime())/(24*60*60*1000));
    switch (repeat.every_unit) {
        case "day":
            return Math.floor(days/repeat.every_n);
        case "week":
            return Math.floor(days/(repeat.every_n*7));
        case "month":
            return Math.floor(monthsBetween(start, from)/repeat.every_n);
        case "year":
            return Math.floor(monthsBetween(start, from)/(repeat.every_n*12));
    }
}

/// The first occurrence strictly after `after`, or null if the schedule is
/// unusable. Only ever a prediction: the server is what actually creates it.
export function nextOccurrence(repeat: Repeat, after: Date = new Date()): Date | null {
    if (repeat.every_n < 1 || !UNITS.includes(repeat.every_unit)) {
        return null;
    }
    const start = isoToDate(repeat.start_date);
    let index = Math.max(0, indexAt(repeat, start, after) - 2);
    for (let step = 0; step < MAX_STEPS; step++, index++) {
        const candidates = datesAt(repeat, start, index)
            .filter((day) => day.getTime() >= start.getTime())
            .map((day) => atTime(day, repeat.time_of_day))
            .filter((t) => t.getTime() > after.getTime())
            .sort((a, b) => a.getTime() - b.getTime());
        if (candidates.length > 0) {
            return candidates[0];
        }
    }
    return null;
}
