
// TODO update this
import { deprecated } from "typesafe-actions"
const { createAction } = deprecated;

const uuidv4 = () => crypto.randomUUID();

import { store, TodoMap, State, getTodo, getRepeat, ActionDummy, Message,
         Shortcut } from "./store";
import { ServerTodoRow, ServerRepeatRow, serverRowToTodo,
         serverRowToRepeat } from "./update";
import { Repeat, RepeatMap, RepeatUnit } from "./repeat";

export const setModal = createAction("SET_MODAL", (resolve) => {
    return (modal: any) => {
        return resolve({ modal});
    };
});

export const logoutResetStore = createAction("LOGOUT_RESET_STORE", (resolve) => {
    return () => {
        return resolve();
    };
});

export const setState = createAction("SET_STATE", (resolve) => {
    return (state: State) => {
        return resolve({ state});
    };
});

export const setServerTodos = createAction("SET_SERVER_TODOS", (resolve) => {
    return (serverTodos: ServerTodoRow[], serverRepeats: ServerRepeatRow[], hash: number) => {
        const todos: TodoMap = { };
        serverTodos.forEach((row) => {
            todos[row.id] = serverRowToTodo(row);
        });
        const repeats: RepeatMap = { };
        serverRepeats.forEach((row) => {
            repeats[row.id] = serverRowToRepeat(row);
        });
        return resolve({ todos, repeats, hash});
    };
});

export const createTodo = createAction("CREATE_TODO", (resolve) => {
    return (title: string, deadline: Date | null | undefined, done: boolean,
            done_time: Date | null | undefined, create_time: Date,
            hide_until_done: boolean, highlight: boolean, id: string = uuidv4()) => {
                const action = resolve({ id, title, deadline, done,
                                         done_time, create_time,
                                         hide_until_done, highlight, action_id: uuidv4()});
                store.dispatch(syncAction(action));
                store.dispatch(setUndoAction(() => deleteTodo(id)));
                return action;
    };
});

export const editTodo = createAction("EDIT_TODO", (resolve) => {
    return (id: string, title: string, deadline: Date | null | undefined, hide_until_done: boolean) => {
        const action = resolve({ id, title, deadline, hide_until_done, action_id: uuidv4()});
        const todo = getTodo(id);
        if (todo) {
            store.dispatch(syncAction(action));
            store.dispatch(setUndoAction(() => editTodo(id, todo.title, todo.deadline, todo.hide_until_done)));
        } else {
            console.warn(`Todo ${id} does not exist`);
        }
        return action;
    };
});

export const toggleDone = createAction("TOGGLE_DONE", (resolve) => {
    return (id: string, done: boolean) => {
        let done_time;
        if (done) {
            done_time = new Date();
        }
        const action = resolve({ id, done, done_time, action_id: uuidv4()});
        store.dispatch(syncAction(action));
        store.dispatch(setUndoAction(() => toggleDone(id, !done))); // TODO undo doesn't set correct done_time
        return action;
    };
});

export const toggleHighlight = createAction("TOGGLE_HIGHLIGHT", (resolve) => {
    return (id: string, highlight: boolean) => {
        const action = resolve({ id, highlight, action_id: uuidv4()});
        store.dispatch(syncAction(action));
        // Note don't bother adding an undo action
        return action;
    };
});

export const deleteTodo = createAction("DELETE_TODO", (resolve) => {
    return (id: string) => {
        const action = resolve({ id, action_id: uuidv4()});
        const todo = getTodo(id);
        if (todo) {
            store.dispatch(syncAction(action));
            store.dispatch(setUndoAction(() =>
                                         createTodo(todo.title, todo.deadline, todo.done,
                                                    todo.done_time, todo.create_time,
                                                    todo.hide_until_done, todo.highlight, id)));
        } else {
            console.warn(`Todo ${id} does not exist`);
        }
        return action;
    };
});

/* Repeating schedules. A schedule is written in the same box as a deadline -
   "every Friday at 5pm" rather than "Friday at 5pm" - so a card can turn from
   one into the other and back. The todos a schedule produces are made by the
   server as each occurrence falls due and are ordinary todos from then on. */

export interface RepeatFields {
    title: string;
    every_n: number;
    every_unit: RepeatUnit;
    weekdays: string | undefined;
    time_of_day: number;
    timezone: string;
    start_date: string;
}

export const createRepeat = createAction("CREATE_REPEAT", (resolve) => {
    return (fields: RepeatFields, create_time: Date, id: string = uuidv4()) => {
        const action = resolve({ id, ...fields, create_time, action_id: uuidv4()});
        store.dispatch(syncAction(action));
        store.dispatch(setUndoAction(() => deleteRepeat(id)));
        return action;
    };
});

export const editRepeat = createAction("EDIT_REPEAT", (resolve) => {
    return (id: string, fields: RepeatFields) => {
        const action = resolve({ id, ...fields, action_id: uuidv4()});
        const repeat = getRepeat(id);
        if (repeat) {
            store.dispatch(syncAction(action));
            store.dispatch(setUndoAction(() => editRepeat(id, {
                title: repeat.title,
                every_n: repeat.every_n,
                every_unit: repeat.every_unit,
                weekdays: repeat.weekdays,
                time_of_day: repeat.time_of_day,
                timezone: repeat.timezone,
                start_date: repeat.start_date,
            })));
        } else {
            console.warn(`Repeat ${id} does not exist`);
        }
        return action;
    };
});

export const deleteRepeat = createAction("DELETE_REPEAT", (resolve) => {
    return (id: string) => {
        const action = resolve({ id, action_id: uuidv4()});
        const repeat = getRepeat(id);
        if (repeat) {
            store.dispatch(syncAction(action));
            store.dispatch(setUndoAction(() => createRepeat({
                title: repeat.title,
                every_n: repeat.every_n,
                every_unit: repeat.every_unit,
                weekdays: repeat.weekdays,
                time_of_day: repeat.time_of_day,
                timezone: repeat.timezone,
                start_date: repeat.start_date,
            }, repeat.create_time, id)));
        } else {
            console.warn(`Repeat ${id} does not exist`);
        }
        return action;
    };
});

export const syncAction = createAction("SYNC_ACTION", (resolve) => {
    return (action: ActionDummy) => {
        return resolve({ action});
    };
});

export const setUndoAction = createAction("SET_UNDO_ACTION", (resolve) => {
    return (redoAction: (() => ActionDummy) | null) => {
        if (redoAction) {
            return resolve({ info: { redoAction, time: new Date()}});
        } else {
            return resolve({ info: null});
        }
    };
});

export const dismissUndo = createAction("DISMISS_UNDO" );

export const syncActionSynced = createAction("SYNC_ACTION_SYNCED", (resolve) => {
    return (action_id: string) => {
        return resolve({ action_id});
    };
});

// TODO allow multiple messages?
export const setMessage = createAction("SET_MESSAGE", (resolve) => {
    return (message: Message | undefined) => {
        return resolve({ message});
    };
});

export const setOnlineAsOf = createAction("SET_ONLINE_AS_OF", (resolve) => {
    return (time: Date | undefined) => {
        return resolve({ time});
    };
});

export const createShortcutContext = createAction("CREATE_SHORTCUT_CONTEXT", (resolve) => {
    return () => {
        return resolve();
    };
});

export const popShortcutContext = createAction("POP_SHORTCUT_CONTEXT", (resolve) => {
    return () => {
        return resolve();
    };
});

export const addShortcut = createAction("ADD_SHORTCUT", (resolve) => {
    return (code: string, shortcut: Shortcut) => {
        return resolve({ code, shortcut});
    };
});

export const removeShortcut = createAction("REMOVE_SHORTCUT", (resolve) => {
    return (code: string) => {
        return resolve({ code});
    };
});

/* Turning one kind of card into the other.
   A todo and a schedule live in different tables, so this is a delete and an
   insert rather than an edit. Both halves go out in the same batch, and undo
   puts both back, so a card can never end up existing twice or not at all. */

function repeatToUndo(id: string, repeat: Repeat) {
    return () => createRepeat({
        title: repeat.title,
        every_n: repeat.every_n,
        every_unit: repeat.every_unit,
        weekdays: repeat.weekdays,
        time_of_day: repeat.time_of_day,
        timezone: repeat.timezone,
        start_date: repeat.start_date,
    }, repeat.create_time, id);
}

export function todoToRepeat(todoId: string, fields: RepeatFields) {
    const todo = getTodo(todoId);
    const repeatId = uuidv4();
    store.dispatch(deleteTodo(todoId) as any);
    store.dispatch(createRepeat(fields, new Date(), repeatId) as any);
    if (todo) {
        store.dispatch(setUndoAction(() => {
            store.dispatch(deleteRepeat(repeatId) as any);
            return createTodo(todo.title, todo.deadline, todo.done, todo.done_time,
                              todo.create_time, todo.hide_until_done, todo.highlight,
                              todoId);
        }));
    }
}

export function repeatToTodo(repeatId: string, title: string,
                             deadline: Date | null, hide_until_done: boolean) {
    const repeat = getRepeat(repeatId);
    const todoId = uuidv4();
    store.dispatch(deleteRepeat(repeatId) as any);
    store.dispatch(createTodo(title, deadline, false, undefined, new Date(),
                              hide_until_done, true, todoId) as any);
    if (repeat) {
        const restore = repeatToUndo(repeatId, repeat);
        store.dispatch(setUndoAction(() => {
            store.dispatch(deleteTodo(todoId) as any);
            return restore();
        }));
    }
}
