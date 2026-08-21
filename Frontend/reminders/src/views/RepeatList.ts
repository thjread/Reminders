import m from "mithril";
import { getRepeatImmutable } from "../models/store";
import RepeatItem from "./RepeatItem";

interface Attrs {
    repeatIds: string[];
}

export default function() {
    let selected: string | null = null;
    let firstPaint = true;

    function toggleSelect(id: string) {
        selected = selected === id ? null : id;
    }

    const RepeatList: m.Component<Attrs> = {
        oninit() {
            selected = null;
            firstPaint = true;
        },

        view(vnode) {
            const animateEnter = !firstPaint;
            firstPaint = false;

            if (selected && !vnode.attrs.repeatIds.includes(selected)) {
                selected = null;
            }
            return m("ul.todo-list.repeat-list", vnode.attrs.repeatIds.map((id) => {
                if (!getRepeatImmutable(id)) {
                    console.warn(`Repeat ${id} does not exist`);
                    return;
                }
                return m(RepeatItem, {
                    key: id,
                    id,
                    selectCallback: toggleSelect,
                    selected: selected === id,
                    animateEnter,
                });
            }));
        },
    };

    return RepeatList;
}
