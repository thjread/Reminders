import XXH from "xxhashjs";

import { Todo, TodoMap } from "./store";
import { Repeat, RepeatMap } from "./repeat";

function dateFormat(d: Date) {
    return Math.floor(d.getTime()/1000);
}

function serializeTodo(id: string, t: Todo) {
    const deadline = t.deadline ? `Some(${dateFormat(t.deadline)})` : "None";
    const done_time = t.done_time ? `Some(${dateFormat(t.done_time)})` : "None";
    // matches Rust's Debug formatting of Option<String>
    const repeat_id = t.repeat_id ? `Some("${t.repeat_id}")` : "None";
    return `[id]:${id},
[title]:"${t.title}",
[deadline]:${deadline},
[done]:${t.done},
[done_time]:${done_time},
[create_time]:${dateFormat(t.create_time)},
[hide_until_done]:${t.hide_until_done},
[highlight]:${t.highlight},
[repeat_id]:${repeat_id},
`;
}

// last_generated is not here: it is the server's own bookkeeping and never
// reaches the client. Mirrors serialize_repeat in serialize.rs.
function serializeRepeat(id: string, r: Repeat) {
    const weekdays = r.weekdays ? `Some("${r.weekdays}")` : "None";
    return `[id]:${id},
[title]:"${r.title}",
[every_n]:${r.every_n},
[every_unit]:"${r.every_unit}",
[weekdays]:${weekdays},
[time_of_day]:${r.time_of_day},
[timezone]:"${r.timezone}",
[start_date]:"${r.start_date}",
[create_time]:${dateFormat(r.create_time)},
`;
}

export function serializeAll(todos: TodoMap, repeats: RepeatMap) {
    let result = "";
    Object.keys(todos).sort().forEach((key) => {
        result += "[\n";
        result += serializeTodo(key, todos[key]);
        result += "]\n";
    });
    Object.keys(repeats).sort().forEach((key) => {
        result += "{\n";
        result += serializeRepeat(key, repeats[key]);
        result += "}\n";
    });
    return result;
}

export function hash(todos: TodoMap, repeats: RepeatMap) {
    const s = serializeAll(todos, repeats);
    return parseInt(XXH.h32(s, 42).toString(10), 10);
}
