import m from "mithril";
import { editTodo, createTodo, createRepeat, editRepeat, todoToRepeat, repeatToTodo,
         RepeatFields, addShortcut,
         createShortcutContext, popShortcutContext } from "../models/actions";
import { showMessage, clearMessage } from "../models/ui";
import { store, getTodo, getRepeat } from "../models/store";
import { formatDateTime } from "../utils";
import { serverUpdate } from "../models/update";
import { Repeat, ScheduleFields, describeRepeat, localTimezone, looksLikeSchedule,
         parseSchedule } from "../models/repeat";
import { REPEAT_SVG } from "./Icons";

// One form for both kinds of card. The time box takes a moment ("Friday at
// 5pm") or a rhythm ("every Friday at 5pm"), and which one you typed is what
// the card becomes - so a one-off can be made repeating, or a schedule turned
// back into a single reminder, without there being two things to choose
// between up front.
export default (context: string, dateParseFunction: (s: string) => Date | null,
                editId: string | null = null) => {
    let title = "";
    let deadlineInputText = "";
    let deadline: Date | null = null;
    let invalidDeadline = false;
    let done = false;
    let hide_until_done = true;
    // set when the box holds a rhythm rather than a moment
    let schedule: ScheduleFields | null = null;
    // whether the box reads as a rhythm at all, which is decided by its
    // opening word rather than by whether it parses - so the form doesn't
    // rearrange itself midway through typing one
    let scheduleMode = false;
    // don't animate the parts that are simply there when the form opens
    let firstRender = true;
    // an id names a todo or a schedule; which one decides what saving does
    let editRepeatId: string | null = null;

    if (editId) {
        const todo = getTodo(editId);
        const repeat = todo ? undefined : getRepeat(editId);
        if (todo) {
            title = todo.title;
            if (todo.deadline) {
                deadline = todo.deadline;
                deadlineInputText = formatDateTime(deadline);
            }
            done = todo.done;
            hide_until_done = todo.hide_until_done;
        } else if (repeat) {
            editRepeatId = editId;
            title = repeat.title;
            // the prose form parses back to the same schedule, so this is a
            // faithful starting point rather than an approximation of one
            deadlineInputText = describeRepeat(repeat);
            readDeadline(deadlineInputText);
        } else {
            console.warn(`Nothing with id ${editId} exists`);
        }
    }

    // Works out whether the box holds a rhythm or a moment, and keeps whichever
    // it is ready for the summary line and for saving.
    function readDeadline(text: string) {
        scheduleMode = looksLikeSchedule(text);
        if (scheduleMode) {
            deadline = null;
            schedule = parseSchedule(text, dateParseFunction);
            invalidDeadline = schedule === null;
            return;
        }
        schedule = null;
        deadline = dateParseFunction(text);
        invalidDeadline = text !== "" && deadline === null;
    }

    function repeatFields(fields: ScheduleFields): RepeatFields {
        return {
            title,
            timezone: localTimezone(),
            ...fields,
            // the field is always present, only its value is optional
            weekdays: fields.weekdays,
        };
    }

    // what the schedule currently adds up to, for the summary line
    function previewRepeat(fields: ScheduleFields): Repeat {
        return { ...repeatFields(fields), create_time: new Date() };
    }

    function submit() {
        if (title === "") {
            showMessage("Please enter a title");
            return;
        }
        if (invalidDeadline) {
            showMessage("Please enter a valid time");
            return;
        }
        if (editRepeatId) {
            if (schedule) {
                store.dispatch(editRepeat(editRepeatId, repeatFields(schedule)));
            } else {
                // a rhythm replaced by a single moment: it stops repeating and
                // becomes an ordinary reminder
                repeatToTodo(editRepeatId, title, deadline, hide_until_done);
            }
        } else if (editId) {
            if (schedule) {
                todoToRepeat(editId, repeatFields(schedule));
            } else {
                store.dispatch(editTodo(editId, title, deadline, hide_until_done));
            }
        } else if (schedule) {
            store.dispatch(createRepeat(repeatFields(schedule), new Date()));
        } else {
            let done_time;
            if (done) { // this should always be false in this branch
                done_time = new Date();
            }
            const highlight = true;
            store.dispatch(createTodo(title, deadline, done, done_time, new Date(),
                                      hide_until_done, highlight));
        }
        serverUpdate();
        dismiss();
    }

    function dismiss() {
        clearMessage();
        m.route.set("/", { c: context });
    }

    // The line under the box, saying what was understood.
    function summary() {
        if (schedule) {
            return m("h3.item-deadline.on-edit-form",
                     [m("span.repeat-icon", m.trust(REPEAT_SVG)),
                      describeRepeat(previewRepeat(schedule))]);
        }
        return m("h3.item-deadline.on-edit-form",
                 deadline ? formatDateTime(deadline) :
                     (invalidDeadline ? "Invalid time" : "No time"));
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
            const t = document.getElementById("title");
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
            const animateCheckbox = !firstRender;
            firstRender = false;
            return m("div.modal", [
                m("div.modal-shadow", {
                    onclick: dismiss,
                }),
                m("main.modal-container",
                  { class: editId ? "edit" : "create" },
                  m("form.modal-form.edit-form", {
                      autocomplete: "off",
                      onsubmit: (e: any) => {
                          e.preventDefault();
                          submit();
                      },
                  }, m("div.modal-form-contents", [
                      m("div.form-top-bar", [
                          m("h2.form-title.title-font", editId ? "EDIT" : "NEW"),
                          m("button[type=button].text-button.on-secondary", {
                              onclick: dismiss }, "Cancel"),
                      ]),
                      m("textarea.text-input#title",
                        {
                          name: "title",
                          placeholder: "Title",
                          "aria-label": "Title",
                          oninput: (e: any) => { title = e.currentTarget.value; },
                          value: title,
                          rows: 7,
                          class: (title.length > 27 || title.indexOf("\n") > -1) ? "expand" : undefined,
                      }),
                      m("input[type=text].text-input",
                        {
                          name: "deadline",
                          placeholder: "Time, or every week on Friday",
                          "aria-label": "time, or how often this repeats",
                          oninput: (e: any) => {
                              deadlineInputText = e.currentTarget.value;
                              readDeadline(deadlineInputText);
                          },
                          value: deadlineInputText,
                      }),
                      summary(),
                      // a schedule has no deadline of its own to show, so the
                      // choice has nothing to apply to until it's a single time
                      scheduleMode ? undefined : m("div.show-in-deadlines", {
                          oncreate(vnode: any) {
                              if (animateCheckbox) {
                                  vnode.dom.classList.add("collapse-enter");
                                  vnode.dom.addEventListener("animationend", () =>
                                      vnode.dom.classList.remove("collapse-enter"));
                              }
                          },
                          onbeforeremove(vnode: any) {
                              vnode.dom.classList.add("collapse-exit");
                              return new Promise((resolve: any) => {
                                  vnode.dom.addEventListener("animationend", resolve);
                              });
                          },
                      }, [
                          m("input#deadline-check[type=checkbox]", {
                              checked: !hide_until_done,
                              onclick: (e: any) => {
                                  hide_until_done = !e.target.checked;
                              },
                          }),
                          m("label.css-check.on-secondary", { for: "deadline-check" }),
                          m("label.deadline-check-label", { for: "deadline-check" },
                            "Show in Deadlines"),
                      ]),
                      m("button[type=submit].pill-button.on-secondary.large.fill",
                        m("div.button-text", "Submit")),
                  ]))),
            ]);
        },
    };
};
