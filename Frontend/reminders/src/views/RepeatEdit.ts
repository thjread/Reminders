import m from "mithril";
import { createRepeat, editRepeat, RepeatFields, addShortcut,
         createShortcutContext, popShortcutContext } from "../models/actions";
import { showMessage, clearMessage } from "../models/ui";
import { store, getRepeat } from "../models/store";
import { formatDateTime } from "../utils";
import { serverUpdate } from "../models/update";
import { Repeat, RepeatUnit, UNITS, describeRepeat, dateToISO, isoToDate,
         encodeWeekdays, weekdaysOf, formatTimeOfDay, localTimezone,
         nextOccurrence, parseTimeOfDay } from "../models/repeat";
import { REPEAT_SVG } from "./Icons";

// The schedule editor. Unlike the rest of the app this is a structured form
// rather than a line of prose: a schedule has several independent parts, and
// picking them apart is exactly where free text stops being a kindness.
const UNIT_LABELS: { [unit: string]: string } = {
    day: "Daily", week: "Weekly", month: "Monthly", year: "Yearly",
};
const UNIT_NOUNS: { [unit: string]: [string, string] } = {
    day: ["day", "days"], week: ["week", "weeks"],
    month: ["month", "months"], year: ["year", "years"],
};
const DAY_INITIALS = ["S", "M", "T", "W", "T", "F", "S"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday",
                   "Thursday", "Friday", "Saturday"];

export default (context: string, dateParseFunction: (s: string) => Date | null,
                editId: string | null = null) => {
    let title = "";
    let unit: RepeatUnit = "week";
    let everyN = 1;
    let everyNText = "1";
    // held separately from the saved value so that flipping to Monthly and
    // back doesn't lose the days you'd picked
    let selectedDays: number[] = [];
    let timeText = "";
    let timeOfDay: number | null = null;
    let invalidTime = false;
    let startText = "";
    let startDate: Date = new Date();
    let invalidStart = false;

    if (editId) {
        const repeat = getRepeat(editId);
        if (repeat) {
            title = repeat.title;
            unit = repeat.every_unit;
            everyN = repeat.every_n;
            everyNText = String(repeat.every_n);
            selectedDays = weekdaysOf(repeat);
            timeOfDay = repeat.time_of_day;
            timeText = formatTimeOfDay(repeat.time_of_day);
            startDate = isoToDate(repeat.start_date);
            startText = formatDateTime(startDate);
        } else {
            console.warn(`Repeat ${editId} does not exist`);
        }
    }

    function fields(): RepeatFields {
        return {
            title,
            every_n: everyN,
            every_unit: unit,
            weekdays: unit === "week" ? encodeWeekdays(selectedDays) : undefined,
            time_of_day: timeOfDay === null ? 0 : timeOfDay,
            timezone: localTimezone(),
            start_date: dateToISO(startDate),
        };
    }

    // what the form currently adds up to, for the summary line
    function preview(): Repeat {
        return { ...fields(), create_time: new Date() };
    }

    function submit() {
        if (title === "") {
            showMessage("Please enter a title");
            return;
        }
        if (timeOfDay === null) {
            showMessage("Please enter a time of day");
            return;
        }
        if (invalidStart) {
            showMessage("Please enter a valid start date");
            return;
        }
        if (!(everyN >= 1 && everyN <= 999)) {
            showMessage("Please repeat between every 1 and every 999");
            return;
        }
        if (editId) {
            store.dispatch(editRepeat(editId, fields()));
        } else {
            store.dispatch(createRepeat(fields(), new Date()));
        }
        serverUpdate();
        dismiss();
    }

    function dismiss() {
        clearMessage();
        m.route.set("/", { c: context });
    }

    function toggleDay(day: number) {
        if (selectedDays.includes(day)) {
            selectedDays = selectedDays.filter((d) => d !== day);
        } else {
            selectedDays = selectedDays.concat(day).sort((a, b) => a - b);
        }
    }

    function unitChips() {
        return m("div.repeat-chips", UNITS.map((u) =>
            m("button[type=button].pill-button.on-secondary.repeat-chip", {
                class: unit === u ? "selected" : undefined,
                "aria-pressed": unit === u ? "true" : "false",
                onclick: () => { unit = u; },
            }, m("div.button-text", UNIT_LABELS[u]))));
    }

    function dayToggles() {
        return m("div.repeat-days", DAY_INITIALS.map((initial, day) =>
            m("button[type=button].repeat-day", {
                class: selectedDays.includes(day) ? "selected" : undefined,
                "aria-pressed": selectedDays.includes(day) ? "true" : "false",
                "aria-label": DAY_NAMES[day],
                onclick: () => { toggleDay(day); },
            }, initial)));
    }

    return {
        oninit() {
            store.dispatch(createShortcutContext());
            store.dispatch(addShortcut("Escape 000", {
                callback: dismiss,
                anywhere: true,
                preventDefault: true,
            }));
            store.dispatch(addShortcut("Enter 010", {
                callback: submit,
                anywhere: true,
                preventDefault: true,
            }));
        },

        onremove() {
            store.dispatch(popShortcutContext());
            document.body.classList.remove("noscroll");
        },

        oncreate() {
            const t = document.getElementById("repeat-title");
            if (t) {
                t.focus();
            }
            document.body.classList.add("noscroll");
        },

        onbeforeremove(vnode: any) {
            vnode.dom.classList.add("modal-exit");
            return new Promise((resolve: any) => {
                vnode.dom.addEventListener("animationend", resolve);
            });
        },

        view() {
            const next = timeOfDay === null ? null : nextOccurrence(preview());
            return m("div.modal", [
                m("div.modal-shadow", { onclick: dismiss }),
                m("main.modal-container",
                  { class: editId ? "edit" : "create" },
                  m("form.modal-form.edit-form.repeat-form", {
                      autocomplete: "off",
                      onsubmit: (e: any) => {
                          e.preventDefault();
                          submit();
                      },
                  }, m("div.modal-form-contents", [
                      m("div.form-top-bar", [
                          m("h2.form-title.title-font", editId ? "EDIT REPEAT" : "NEW REPEAT"),
                          m("button[type=button].text-button.on-secondary", {
                              onclick: dismiss }, "Cancel"),
                      ]),
                      m("textarea.text-input#repeat-title",
                        {
                          name: "title",
                          placeholder: "Title",
                          "aria-label": "Title",
                          oninput: (e: any) => { title = e.currentTarget.value; },
                          value: title,
                          rows: 3,
                          class: (title.length > 27 || title.indexOf("\n") > -1) ? "expand" : undefined,
                      }),

                      m("div.repeat-row", [
                          m("h4.repeat-label", "Repeats"),
                          unitChips(),
                      ]),

                      m("div.repeat-row", [
                          m("h4.repeat-label", "Every"),
                          m("input[type=number].text-input.repeat-number#repeat-every", {
                              min: 1, max: 999,
                              "aria-label": "interval",
                              oninput: (e: any) => {
                                  everyNText = e.currentTarget.value;
                                  const parsed = parseInt(everyNText, 10);
                                  everyN = isNaN(parsed) ? 0 : parsed;
                              },
                              value: everyNText,
                          }),
                          m("span.repeat-noun", UNIT_NOUNS[unit][everyN === 1 ? 0 : 1]),
                      ]),

                      unit === "week" ?
                          m("div.repeat-row", [
                              m("h4.repeat-label", "On"),
                              dayToggles(),
                          ]) :
                          undefined,

                      m("input[type=text].text-input#repeat-time",
                        {
                          name: "time",
                          placeholder: "Time of day",
                          "aria-label": "time of day",
                          oninput: (e: any) => {
                              timeText = e.currentTarget.value;
                              timeOfDay = parseTimeOfDay(timeText);
                              invalidTime = timeText.trim() !== "" && timeOfDay === null;
                          },
                          value: timeText,
                      }),

                      m("input[type=text].text-input#repeat-start",
                        {
                          name: "start",
                          placeholder: "Starts",
                          "aria-label": "starts",
                          oninput: (e: any) => {
                              startText = e.currentTarget.value;
                              if (startText.trim() === "") {
                                  startDate = new Date();
                                  invalidStart = false;
                              } else {
                                  const parsed = dateParseFunction(startText);
                                  invalidStart = parsed === null;
                                  if (parsed) {
                                      startDate = parsed;
                                  }
                              }
                          },
                          value: startText,
                      }),

                      m("h3.item-deadline.on-edit-form.repeat-summary",
                        timeOfDay === null ?
                            (invalidTime ? "Invalid time of day" : "Set a time of day") :
                            [m("span.repeat-icon", m.trust(REPEAT_SVG)), describeRepeat(preview())]),
                      m("h3.item-deadline.on-edit-form.repeat-next-line",
                        invalidStart ? "Invalid start date" :
                            (next ? "Next " + formatDateTime(next) : "Nothing scheduled")),

                      m("button[type=submit].pill-button.on-secondary.large.fill",
                        m("div.button-text", editId ? "Save" : "Add repeat")),
                  ]))),
            ]);
        },
    };
};
