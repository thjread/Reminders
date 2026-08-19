
import { ActionType, getType } from "typesafe-actions";
import { hash } from "./serialize";

import { State, initState, Todo, ActionDummy } from "./store";
import { Repeat } from "./repeat";
import * as actions from "./actions";
export type Action = ActionType<typeof actions>;
import Immutable from "seamless-immutable";

function hashOf(state: State) {
    return hash(state.todos.asMutable({ deep: true }),
                state.repeats.asMutable({ deep: true }));
}

function repeatFromPayload(payload: any, create_time: Date): Repeat {
    const repeat: Repeat = {
        title: payload.title,
        every_n: payload.every_n,
        every_unit: payload.every_unit,
        time_of_day: payload.time_of_day,
        timezone: payload.timezone,
        start_date: payload.start_date,
        create_time,
    };
    if (payload.weekdays) {
        repeat.weekdays = payload.weekdays;
    }
    return repeat;
}

export default (state: State, action: Action) => {
    switch (action.type) {
        case getType(actions.setModal):
            return state.set("modal", action.payload.modal);
        case getType(actions.logoutResetStore):
            return initState;
        case getType(actions.createTodo): {
            const id = action.payload.id;
            const title = action.payload.title;
            const done = action.payload.done;
            const deadline = action.payload.deadline;
            const done_time = action.payload.done_time;
            const create_time = action.payload.create_time;
            const hide_until_done = action.payload.hide_until_done;
            const highlight = action.payload.highlight;
            const new_todo: Todo = {
                title,
                done,
                create_time,
                hide_until_done,
                highlight,
            };
            if (deadline) {
                new_todo.deadline = deadline;
            }
            if (done_time) {
                new_todo.done_time = done_time;
            }
            const s = state.set("todos", state.todos.merge({
                [id]: new_todo,
            }));
            return s.set("hash", hashOf(s));
        }
        case getType(actions.editTodo): {
            const id = action.payload.id;
            const title = action.payload.title;
            const deadline = action.payload.deadline;
            const old_todo = state.todos[id];
            if (!old_todo) {
                // e.g. a queued edit replayed after the todo was deleted on
                // another device
                console.warn(`Cannot edit todo ${id}: does not exist`);
                return state;
            }
            const hide_until_done = action.payload.hide_until_done;
            const new_todo: Todo = {
                title,
                done: old_todo.done,
                create_time: new Date(old_todo.create_time.getTime()),
                hide_until_done,
                highlight: old_todo.highlight,
            };
            if (old_todo.repeat_id) {
                new_todo.repeat_id = old_todo.repeat_id;
            }
            if (deadline) {
                new_todo.deadline = deadline;
            }
            if (old_todo.done_time) {
                new_todo.done_time = new Date(old_todo.done_time.getTime());
            }
            const s = state.set("todos", state.todos.merge({
                [id]: new_todo,
            }));
            return s.set("hash", hashOf(s));
        }
        case getType(actions.toggleDone): {
            const id = action.payload.id;
            if (!state.todos[id]) {
                console.warn(`Cannot toggle done on todo ${id}: does not exist`);
                return state;
            }
            const done = action.payload.done;
            const done_time = action.payload.done_time;
            const s = state.setIn(["todos", id, "done"], done)
                .setIn(["todos", id, "done_time"], done_time);
            return s.set("hash", hashOf(s));
        }
        case getType(actions.toggleHighlight): {
            const id = action.payload.id;
            if (!state.todos[id]) {
                console.warn(`Cannot toggle highlight on todo ${id}: does not exist`);
                return state;
            }
            const highlight = action.payload.highlight;
            const s = state.setIn(["todos", id, "highlight"], highlight);
            return s.set("hash", hashOf(s));
        }
        case getType(actions.deleteTodo): {
            const id = action.payload.id;
            const s = state.set("todos", state.todos.without(id));
            return s.set("hash", hashOf(s));
        }
        case getType(actions.createRepeat): {
            const s = state.set("repeats", state.repeats.merge({
                [action.payload.id]: repeatFromPayload(action.payload, action.payload.create_time),
            }));
            return s.set("hash", hashOf(s));
        }
        case getType(actions.editRepeat): {
            const id = action.payload.id;
            const old_repeat = state.repeats[id];
            if (!old_repeat) {
                // e.g. a queued edit replayed after the schedule was deleted
                // on another device
                console.warn(`Cannot edit repeat ${id}: does not exist`);
                return state;
            }
            const s = state.set("repeats", state.repeats.merge({
                [id]: repeatFromPayload(action.payload,
                                        new Date(old_repeat.create_time.getTime())),
            }));
            return s.set("hash", hashOf(s));
        }
        case getType(actions.deleteRepeat): {
            const id = action.payload.id;
            let s = state.set("repeats", state.repeats.without(id));
            // mirrors ON DELETE SET NULL on todos.repeat_id: the occurrences
            // already made are real outstanding tasks, they just stop being
            // part of a series
            const orphaned = Object.keys(s.todos).filter((t) => s.todos[t].repeat_id === id);
            if (orphaned.length > 0) {
                s = s.set("todos", s.todos.merge(
                    Object.fromEntries(orphaned.map((t) =>
                        [t, s.todos[t].without("repeat_id")])),
                ));
            }
            return s.set("hash", hashOf(s));
        }
        case getType(actions.syncAction): {
            const sync_action = action.payload.action;
            return state.set("syncActions", state.syncActions.concat(sync_action as ActionDummy));
        }
        case getType(actions.setUndoAction): {
            const undo_info = action.payload.info;
            return state.set("undoAction", undo_info);
        }
        case getType(actions.syncActionSynced): {
            const action_id = action.payload.action_id;
            return state.set("syncActions",
                             state.syncActions.filter(
                                 (a) => a.payload.action_id !== action_id,
                             ));
        }
        case getType(actions.setState):
            return action.payload.state;
        case getType(actions.setServerTodos): {
            const serverHash = action.payload.hash;
            const s = state.set("todos", action.payload.todos)
                .set("repeats", action.payload.repeats);
            return s.set("hash", serverHash);
        }
        case getType(actions.setMessage): {
            const message = action.payload.message;
            return state.set("message", message);
        }
        case getType(actions.setOnlineAsOf): {
            const time = action.payload.time;
            return state.set("onlineAsOf", time);
        }
        case getType(actions.createShortcutContext): {
            return state.set("shortcutStack", Immutable([{ }]).concat(state.shortcutStack));
        }
        case getType(actions.popShortcutContext): {
            return state.set("shortcutStack", state.shortcutStack.slice(1, state.shortcutStack.length));
        }
        case getType(actions.addShortcut): {
            const code = action.payload.code;
            const shortcut = action.payload.shortcut;
            if (state.shortcutStack.length > 0) {
                const shortcuts = Immutable(state.shortcutStack[0]);
                return state.setIn(["shortcutStack", 0], shortcuts.merge({
                    [code]: shortcut,
                }));
            }
            // previously fell through to the removeShortcut case here, which
            // was surely unintended; adding a shortcut with no context open
            // is now a no-op
            return state;
        }
        case getType(actions.removeShortcut): {
            const code = action.payload.code;
            const shortcuts = Immutable(state.shortcutStack[0]);
            return state.setIn(["shortcutStack", 0], shortcuts.without(code));
        }
        default:
            return state;
    }
};
