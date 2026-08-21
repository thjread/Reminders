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

import { MONTH_SHORT, ordinal } from "../utils";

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
   is a small enough thing to parse here rather than reaching for a library. */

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

// The prose form of a schedule. This is also what the editor puts back in the
// text box when you edit an existing repeat, so parseSchedule has to read it
// back as the same schedule.
export function describeRepeat(repeat: Repeat, now: Date = new Date()): string {
    // Every second week lands on one of two weeks and the phrase alone doesn't
    // say which, so an interval above one has to spell its start out. Without
    // that, editing a schedule and saving it untouched would quietly drag it
    // onto today's phase. At an interval of one there is no phase to lose: the
    // weekday, month day and month are all in the words already. A daily
    // schedule is the exception: "Every day" names no day at all, so one that
    // hasn't begun yet needs to say when it does.
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const phased = repeat.every_n > 1 ||
        (repeat.every_unit === "day" && isoToDate(repeat.start_date) > today);
    // "on the 15th" and the start date would be two answers to one question,
    // so for these the start date is the one that speaks
    const rhythm = phased && (repeat.every_unit === "month" || repeat.every_unit === "year") ?
        (repeat.every_n === 1 ? `Every ${repeat.every_unit}` :
            `Every ${repeat.every_n} ${repeat.every_unit}s`) :
        describeRhythm(repeat);
    // midnight means no particular time, exactly as it does for a todo's
    // deadline, so it goes unmentioned rather than reading "at 12:00am"
    const time = repeat.time_of_day === 0 ?
        "" : ` at ${formatTimeOfDay(repeat.time_of_day)}`;
    const start = phased ? ` starting ${describeDate(firstFiring(repeat))}` : "";
    return rhythm + time + start;
}

// The day the schedule first actually fires. start_date is only an anchor for
// the arithmetic: if its time of day had already gone by the time the schedule
// was written then nothing happens on it, and calling that the start would be
// a small lie. Re-anchoring here is safe because the day returned is itself an
// occurrence, so it sits on the same run of dates.
function firstFiring(repeat: Repeat): string {
    const first = nextOccurrence(repeat, new Date(repeat.create_time.getTime()));
    if (first === null) {
        return repeat.start_date;
    }
    // except where a short month has clamped it - for a monthly or yearly
    // schedule the day of the month is the phase, and moving onto the 28th
    // would drag every later month back with it
    if ((repeat.every_unit === "month" || repeat.every_unit === "year") &&
        first.getDate() !== isoToDate(repeat.start_date).getDate()) {
        return repeat.start_date;
    }
    return dateToISO(first);
}

function describeDate(iso: string): string {
    const d = isoToDate(iso);
    return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]} ${d.getFullYear()}`;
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

/* Reading a schedule back out of prose.
   The recurrence part is small enough to parse here; anything that is just a
   date ("starting sep 3", "on 21 Aug") is handed to the app's own date parser,
   which is the same one the deadline field uses. Nothing is ever guessed: if a
   phrase isn't understood the editor says so rather than quietly picking
   something, since a schedule that silently means the wrong thing is worse
   than one that refuses to be typed. */

export interface ScheduleFields {
    every_n: number;
    every_unit: RepeatUnit;
    weekdays?: string;
    time_of_day: number;
    start_date: string;
}

type DateParser = (s: string) => Date | null;

const DAY_WORDS: { [word: string]: number } = {
    sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2,
    wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4,
    fri: 5, friday: 5, sat: 6, saturday: 6,
};
const UNIT_WORDS: { [word: string]: RepeatUnit } = {
    day: "day", days: "day", week: "week", weeks: "week",
    month: "month", months: "month", year: "year", years: "year",
};
// the shorthands people reach for instead of spelling out an interval
const PRESET_WORDS: { [word: string]: [RepeatUnit, number] } = {
    daily: ["day", 1], weekly: ["week", 1], fortnightly: ["week", 2],
    biweekly: ["week", 2], monthly: ["month", 1],
    yearly: ["year", 1], annually: ["year", 1],
};
const NUMBER_WORDS: { [word: string]: number } = {
    a: 1, an: 1, one: 1, other: 2, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
// dropped wherever they appear: they join the phrase together but carry
// nothing we need ("every 2 weeks on Mon and Thu")
const FILLER_WORDS = ["and", "on", "the", "of"];

// Whether this reads as a rhythm rather than a single moment. Decided on the
// opening word alone, so that a half-typed "every wed..." stays a rhythm
// instead of flickering back to being a plain time whenever it doesn't parse.
export function looksLikeSchedule(text: string): boolean {
    const s = text.toLowerCase().trim().replace(/\s+/g, " ");
    if (/^every\b/.test(s)) {
        return true;
    }
    return Object.keys(PRESET_WORDS).some((w) => s === w || s.startsWith(w + " "));
}

/// The schedule the words describe, or null if they don't describe one.
export function parseSchedule(text: string, parseDate: DateParser,
                              now: Date = new Date()): ScheduleFields | null {
    let s = text.toLowerCase().trim().replace(/,/g, " ").replace(/\s+/g, " ");
    if (s === "") {
        return null;
    }

    // an explicit anchor, which also settles which month day or month a
    // monthly or yearly schedule lands on
    let anchorText: string | null = null;
    const anchor = /\s(?:starting|start|starts|from|beginning)\s+(.+)$/.exec(" " + s);
    if (anchor) {
        anchorText = anchor[1].trim();
        s = (" " + s).slice(0, anchor.index).trim();
    }

    // the time of day, either flagged with "at" or just left on the end
    let timeOfDay: number | null = null;
    const at = /\s+at\s+(.+)$/.exec(s);
    if (at) {
        timeOfDay = parseTimeOfDay(at[1]);
        if (timeOfDay === null) {
            return null;
        }
        s = s.slice(0, at.index).trim();
    } else {
        const trailing = /\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)|noon|midday|midnight)$/.exec(s);
        if (trailing) {
            timeOfDay = parseTimeOfDay(trailing[1]);
            s = s.slice(0, trailing.index).trim();
        }
    }

    if (s in PRESET_WORDS) {
        const [unit, n] = PRESET_WORDS[s];
        return anchored(unit, n, undefined, timeOfDay, anchorText, parseDate, now);
    }
    if (s.startsWith("every ")) {
        s = s.slice(6);
    } else {
        return null;
    }

    let words = s.split(" ").filter((w) => w !== "" && !FILLER_WORDS.includes(w));
    if (words.length === 0) {
        return null;
    }
    if (words.length === 1 && /^weekdays?$/.test(words[0])) {
        return anchored("week", 1, WEEKDAYS_MON_FRI, timeOfDay, anchorText, parseDate, now);
    }
    if (words.length === 1 && /^weekends?$/.test(words[0])) {
        return anchored("week", 1, WEEKENDS, timeOfDay, anchorText, parseDate, now);
    }

    // a leading count: "3 days", "other Friday"
    let everyN = 1;
    if (/^\d+$/.test(words[0])) {
        everyN = parseInt(words[0], 10);
        words = words.slice(1);
    } else if (words[0] in NUMBER_WORDS && words.length > 1) {
        everyN = NUMBER_WORDS[words[0]];
        words = words.slice(1);
    }
    if (!(everyN >= 1 && everyN <= 999)) {
        return null;
    }
    if (words.length === 0) {
        return null;
    }
    // "every Friday", "every Mon and Thu" - a bare list of days means weeks
    if (words.every((w) => w in DAY_WORDS)) {
        return anchored("week", everyN, daysToString(words), timeOfDay,
                        anchorText, parseDate, now);
    }
    if (words[0] === "fortnight" || words[0] === "fortnights") {
        return anchored("week", 2*everyN, undefined, timeOfDay, anchorText, parseDate, now);
    }

    const unit = UNIT_WORDS[words[0]];
    if (unit === undefined) {
        return null;
    }
    const rest = words.slice(1);
    if (rest.length === 0) {
        return anchored(unit, everyN, undefined, timeOfDay, anchorText, parseDate, now);
    }
    // "every 2 weeks on Mon and Thu"
    if (unit === "week" && rest.every((w) => w in DAY_WORDS)) {
        return anchored("week", everyN, daysToString(rest), timeOfDay,
                        anchorText, parseDate, now);
    }
    // "every month on the 15th" - resolved here rather than by the date
    // parser, which would always read a bare day number as the next one to
    // come round and so nudge a schedule forward a month on its own due date
    if (unit === "month" && anchorText === null && rest.length === 1) {
        const day = ordinalDay(rest[0]);
        if (day !== null) {
            const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            let start = new Date(now.getFullYear(), now.getMonth(), day);
            if (start < today) {
                start = new Date(now.getFullYear(), now.getMonth() + 1, day);
            }
            return {
                every_n: everyN, every_unit: "month", weekdays: undefined,
                time_of_day: timeOfDay === null ? 0 : timeOfDay,
                start_date: dateToISO(start),
            };
        }
    }
    // "every year on 21 Aug" - the tail is a date, so it anchors the schedule
    // rather than describing its rhythm
    if ((unit === "month" || unit === "year") && anchorText === null) {
        return anchored(unit, everyN, undefined, timeOfDay, rest.join(" "), parseDate, now);
    }
    return null;
}

function daysToString(words: string[]): string {
    return encodeWeekdays(words.map((w) => DAY_WORDS[w])) as string;
}

// Works out which day the schedule hangs off. Without an anchor that is today,
// which is what makes "every 3 days" mean "starting now".
function anchored(unit: RepeatUnit, everyN: number, weekdays: string | undefined,
                  timeOfDay: number | null, anchorText: string | null,
                  parseDate: DateParser, now: Date): ScheduleFields | null {
    let start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (anchorText !== null) {
        const parsed = parseDate(anchorText);
        if (parsed === null) {
            return null;
        }
        start = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
        // a time written into the anchor counts as the time of day, so
        // "every week starting Friday 5pm" needs saying only once
        if (timeOfDay === null && !(parsed.getHours() === 0 && parsed.getMinutes() === 0)) {
            timeOfDay = parsed.getHours()*60 + parsed.getMinutes();
        }
    }
    return {
        every_n: everyN,
        every_unit: unit,
        weekdays,
        // no time given means no particular time, as it does for a deadline
        time_of_day: timeOfDay === null ? 0 : timeOfDay,
        start_date: dateToISO(start),
    };
}

// "15", "15th" -> 15; anything outside a month's worth of days is not a day
function ordinalDay(word: string): number | null {
    const match = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(word);
    if (!match) {
        return null;
    }
    const day = parseInt(match[1], 10);
    return (day >= 1 && day <= 31) ? day : null;
}
