diesel::table! {
    subscriptions (endpoint) {
        endpoint -> Varchar,
        p256dh -> Varchar,
        auth -> Varchar,
        userid -> Uuid,
    }
}

diesel::table! {
    push_state (onerow) {
        onerow -> Bool,
        last_notify -> Timestamp,
    }
}

diesel::table! {
    repeats (id) {
        id -> Uuid,
        userid -> Uuid,
        title -> Varchar,
        every_n -> Int4,
        every_unit -> Varchar,
        weekdays -> Nullable<Varchar>,
        time_of_day -> Int4,
        timezone -> Varchar,
        start_date -> Date,
        last_generated -> Timestamp,
        create_time -> Timestamp,
    }
}

diesel::table! {
    todos (id) {
        id -> Uuid,
        userid -> Uuid,
        title -> Varchar,
        deadline -> Nullable<Timestamp>,
        done -> Bool,
        done_time -> Nullable<Timestamp>,
        create_time -> Timestamp,
        hide_until_done -> Bool,
        highlight -> Bool,
        repeat_id -> Nullable<Uuid>,
    }
}

diesel::table! {
    users (userid) {
        userid -> Uuid,
        username -> Varchar,
        hash -> Bpchar,
        signup -> Timestamp,
        todo_hash -> Numeric,
    }
}

diesel::joinable!(subscriptions -> users (userid));
diesel::joinable!(todos -> users (userid));
diesel::joinable!(repeats -> users (userid));
diesel::joinable!(todos -> repeats (repeat_id));

diesel::allow_tables_to_appear_in_same_query!(repeats, subscriptions, todos, users,);
