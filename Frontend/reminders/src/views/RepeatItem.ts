import m from "mithril";
import { store, getRepeatImmutable } from "../models/store";
import { deleteRepeat } from "../models/actions";
import { formatDateTime } from "../utils";
import { serverUpdate } from "../models/update";
import { describeRhythm, formatTimeOfDay, nextOccurrence, localTimezone } from "../models/repeat";
import { REPEAT_SVG } from "./Icons";

interface Attrs {
    id: string;
    selectCallback: (id: string) => void;
    selected: boolean;
    animateEnter: boolean;
}

// A row in the Repeating list. Deliberately shaped like a todo row - same
// select-to-reveal-options gesture - but it is a schedule, so there is nothing
// to tick off: only Edit and Delete.
const RepeatItem = (): m.Component<Attrs> => {
    return {
        oncreate(vnode) {
            if (vnode.attrs.animateEnter) {
                vnode.dom.classList.add("item-enter");
                vnode.dom.addEventListener("animationend",
                                           () => vnode.dom.classList.remove("item-enter"));
            }
        },

        onbeforeremove(vnode: any) {
            vnode.dom.classList.add("item-exit");
            return new Promise((resolve: any) => {
                vnode.dom.addEventListener("animationend", resolve);
            });
        },

        view(vnode) {
            const id = vnode.attrs.id;
            const immutable = getRepeatImmutable(id);
            if (!immutable) {
                console.warn(`Repeat ${id} does not exist`);
                return;
            }
            const repeat = immutable.asMutable({ deep: true });
            const selected = vnode.attrs.selected;
            const next = nextOccurrence(repeat);
            // only worth mentioning when it isn't this device's own zone,
            // where it would just be noise
            const elsewhere = repeat.timezone !== localTimezone();

            return m("li.item.repeat-item", {
                class: selected ? "selected" : undefined,
            }, [
                m("div.item-main", {
                    onclick: () => vnode.attrs.selectCallback(id),
                }, [
                    m("div.item-first", [
                        m("span.repeat-icon.repeat-item-icon", m.trust(REPEAT_SVG)),
                        m("h2.item-title", repeat.title),
                    ]),
                    m("div.repeat-when", [
                        m("h3.item-deadline.repeat-rhythm",
                          `${describeRhythm(repeat)} at ${formatTimeOfDay(repeat.time_of_day)}`),
                        m("h3.item-deadline.repeat-next",
                          next ?
                              "Next " + formatDateTime(next) + (elsewhere ? ` (${repeat.timezone})` : "") :
                              "Nothing scheduled"),
                    ]),
                ]),
                m("div.item-options", [
                    m("button.pill-button.on-secondary.option-button", {
                        tabindex: selected ? 0 : -1,
                        onclick: () => {
                            m.route.set("/", { c: m.route.param("c"), r: id });
                        },
                    }, "Edit"),
                    m("button.pill-button.on-secondary.option-button", {
                        tabindex: selected ? 0 : -1,
                        onclick: () => {
                            store.dispatch(deleteRepeat(id));
                            serverUpdate();
                        },
                    }, "Delete"),
                ]),
            ]);
        },
    };
};

export default RepeatItem;
