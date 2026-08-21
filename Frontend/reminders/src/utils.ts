import Immutable from "seamless-immutable";

// accepts dates read straight out of the seamless-immutable store as well as
// plain Dates (they're the same object at runtime; ImmutableDate just lacks
// the mutating methods at the type level)
type ReadonlyDate = Date | Immutable.ImmutableDate;

const DOW_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DOW_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday",
                  "Thursday", "Friday", "Saturday"];
export const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                   "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];

export function ordinal(n: number): string {
    const suffix = (n % 100 >= 11 && n % 100 <= 13) ? "th" :
        ["th", "st", "nd", "rd"][n % 10] || "th";
    return `${n}${suffix}`;
}

// Whole days between two calendar days, ignoring the time of day. Counted on
// the calendar rather than in milliseconds so that a clock change, which makes
// one day 23 or 25 hours long, doesn't shift a date into the wrong bucket.
function daysUntil(d: ReadonlyDate, now: ReadonlyDate): number {
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const to = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    return Math.round((to.getTime() - from.getTime())/(24*60*60*1000));
}

// Deadlines are read at a glance, so near ones are named rather than dated:
// "Today 5:00pm", "Friday 9:00am", and only further out "Fri 21st Aug".
export function formatDateTime(d: ReadonlyDate, now: Date = new Date()): string {
    const days = daysUntil(d, now);
    let day: string;
    if (days === -1) {
        day = "Yesterday";
    } else if (days === 0) {
        day = "Today";
    } else if (days === 1) {
        day = "Tomorrow";
    } else if (d.getTime() > now.getTime() && days < 7) {
        // near enough that the weekday alone places it
        day = DOW_LONG[d.getDay()];
    } else {
        day = `${DOW_SHORT[d.getDay()]} ${ordinal(d.getDate())} ${MONTH_SHORT[d.getMonth()]}`;
    }
    const year = d.getFullYear() === now.getFullYear() ? "" : `${d.getFullYear()} `;
    // midnight means the deadline is a day rather than a moment, so no time
    const hours = d.getHours();
    const minutes = d.getMinutes();
    const time = (hours === 0 && minutes === 0) ? "" :
        ` ${hours % 12 === 0 ? 12 : hours % 12}:${String(minutes).padStart(2, "0")}` +
        `${hours < 12 ? "am" : "pm"}`;
    return year + day + time;
}

export function dateColorClass(d: ReadonlyDate, now: Date = new Date()): string | undefined {
    if (d.getTime() <= now.getTime()) {
        return "due";
    }
    const days = daysUntil(d, now);
    if (days === 0) {
        return "today";
    } else if (days === 1) {
        return "tomorrow";
    } else if (days < 3) {
        return "overmorrow";
    } else if (days < 7) {
        return "week";
    } else {
        return "later";
    }
}

export function dateTimeReviver(_: any, value: any) {
    if (typeof value === "string") {
        const reISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2}(?:\.\d*))(?:Z|(\+|-)([\d|:]*))?$/;
        if (reISO.exec(value)) {
            return new Date(value);
        }
    }
    return value;
}

export function urlBase64ToUint8Array(base64String: string) {
    const padding = "=".repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding)
        .replace(/-/g, "+")
        .replace(/_/g, "/")
    ;
    const rawData = window.atob(base64);
    return Uint8Array.from([...Array.from(rawData)].map((char) => char.charCodeAt(0)));
}
