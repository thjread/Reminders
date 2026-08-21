// Turning what someone typed into a date.
//
// chrono's British English is the base: it reads 3/4/2026 as the third of
// April rather than the fourth of March, which is the whole difference for
// anyone here. On top of that sit the handful of idioms it doesn't know -
// chrono quietly drops the "week" in "Thursday week" and reads "end of the
// month" as a month away, both of which are worse than not parsing at all.
import * as chrono from "chrono-node";

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday",
                  "thursday", "friday", "saturday"];
const WEEKDAY_PATTERN =
    "(sun|mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?)(?:day)?";

// A fortnight is just two weeks, so it can be handed straight to chrono once
// it's spelled the way chrono expects.
const REWRITES: [RegExp, string][] = [
    [/\b(?:a|one)\s+fortnight\b/g, "2 weeks"],
    [/\b(\d+)\s+fortnights?\b/g, "$1 fortnights"],
    [/\bfortnight\b/g, "2 weeks"],
    // "this coming Friday" is just the next Friday
    [/\bthis\s+coming\b/g, "next"],
];

function weekdayIndex(word: string): number {
    const w = word.toLowerCase();
    return WEEKDAYS.findIndex((d) => d.startsWith(w.slice(0, 3)));
}

function startOfDay(d: Date): Date {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

// The next such weekday strictly after `from`.
function nextWeekday(from: Date, weekday: number): Date {
    const d = startOfDay(from);
    const ahead = ((weekday - d.getDay() + 7) % 7) || 7;
    d.setDate(d.getDate() + ahead);
    return d;
}

/// The idioms chrono either doesn't know or gets wrong. Each returns a date
/// outright rather than rewriting the text, because none of them can be said
/// in a way chrono would understand.
function british(text: string, ref: Date): Date | null {
    // "Thursday week" / "a week on Thursday" - the one after the coming one
    const weekAfter = new RegExp(
        `^(?:a\\s+week\\s+(?:on|this|next)\\s+${WEEKDAY_PATTERN}` +
        `|${WEEKDAY_PATTERN}\\s+week)$`, "i").exec(text);
    if (weekAfter) {
        const day = weekdayIndex(weekAfter[1] || weekAfter[2]);
        if (day >= 0) {
            const d = nextWeekday(ref, day);
            d.setDate(d.getDate() + 7);
            return d;
        }
    }
    // chrono reads "end of the month" as a month from now
    if (/^(?:the\s+)?end\s+of\s+(?:the\s+|this\s+)?month$/i.test(text)) {
        return new Date(ref.getFullYear(), ref.getMonth() + 1, 0);
    }
    if (/^(?:the\s+)?end\s+of\s+(?:the\s+|this\s+)?week$/i.test(text)) {
        return nextWeekday(ref, 0); // the coming Sunday
    }
    if (/^(?:the\s+)?end\s+of\s+(?:the\s+|this\s+)?year$/i.test(text)) {
        return new Date(ref.getFullYear(), 11, 31);
    }
    return null;
}

export function parseDate(text: string, ref: Date = new Date()): Date | null {
    const trimmed = text.trim().replace(/\s+/g, " ");
    if (trimmed === "") {
        return null;
    }
    const idiom = british(trimmed, ref);
    if (idiom !== null) {
        return idiom;
    }
    let s = trimmed;
    for (const [pattern, replacement] of REWRITES) {
        s = s.replace(pattern, replacement);
    }
    // a bare duration means that far from now, so "2 weeks" reads as a
    // deadline rather than as nothing at all
    return chronoDate(s, ref) ?? chronoDate("in " + s, ref);
}

function chronoDate(text: string, ref: Date): Date | null {
    const [result] = chrono.en.GB.parse(text, ref, { forwardDate: true });
    if (!result) {
        return null;
    }
    const date = result.start.date();
    // Left to itself chrono fills an unstated time in from the clock, so
    // "3 Sept" would land at whatever time it happened to be typed. A date
    // with no time is a day rather than a moment, which is what midnight
    // means everywhere else here.
    return result.start.isCertain("hour") ?
        date : new Date(date.getFullYear(), date.getMonth(), date.getDate());
}
