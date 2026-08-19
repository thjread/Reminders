use crate::models::*;
use crate::schema;
use crate::schema::repeats::dsl as repeats_dsl;
use crate::schema::subscriptions::dsl as subscriptions_dsl;
use crate::schema::todos::dsl as todos_dsl;
use crate::schema::users::dsl as users_dsl;
use crate::schedule::{Schedule, MAX_PER_RUN};
use crate::serialize::hash;
use anyhow::Error;
use bigdecimal::BigDecimal;
use bigdecimal::ToPrimitive;
use diesel::pg::PgConnection;
use diesel::prelude::*;
use diesel::r2d2::{ConnectionManager, Pool};
use serde::{Deserialize, Serialize};
use std::env;
use uuid::Uuid;

pub type DbPool = Pool<ConnectionManager<PgConnection>>;

pub fn establish_connection() -> DbPool {
    let database_url = env::var("DATABASE_URL").expect("DATABASE_URL must be set");
    let manager = ConnectionManager::<PgConnection>::new(database_url);
    Pool::builder()
        .min_idle(Some(1))
        .build(manager)
        .expect("Failed to create pool.")
}

// TODO don't send completed todos?
fn todos_query(connection: &mut PgConnection, userid: Uuid) -> Result<Vec<Todo>, Error> {
    todos_dsl::todos
        .filter(todos_dsl::userid.eq(userid))
        .order(todos_dsl::id) // so that serialization is reproducible
        .load::<Todo>(connection)
        .map_err(|e| e.into()) // TODO limit total number?
}

fn repeats_query(connection: &mut PgConnection, userid: Uuid) -> Result<Vec<Repeat>, Error> {
    repeats_dsl::repeats
        .filter(repeats_dsl::userid.eq(userid))
        .order(repeats_dsl::id) // so that serialization is reproducible
        .load::<Repeat>(connection)
        .map_err(|e| e.into())
}

/// Recompute and store the user's sync hash from what is now in the database.
/// Called after anything that changes their todos or repeats, including
/// occurrences the generation loop materialised on its own.
fn refresh_hash(connection: &mut PgConnection, userid: Uuid) -> Result<u64, Error> {
    let todos = todos_query(connection, userid)?;
    let repeats = repeats_query(connection, userid)?;
    let hash = hash(&todos, &repeats);
    set_todo_hash(connection, userid, BigDecimal::from(hash.0))?;
    Ok(hash.0)
}

fn get_todo_hash(connection: &mut PgConnection, userid: Uuid) -> Result<u64, Error> {
    users_dsl::users
        .select(users_dsl::todo_hash)
        .find(userid)
        .get_result::<BigDecimal>(connection)
        .map_err(Error::from)
        .map(|d| d.to_u64())
        .transpose()
        .unwrap_or_else(|| Err(anyhow::anyhow!("Failed to convert hash to u64")))
}

fn set_todo_hash(
    connection: &mut PgConnection,
    userid: Uuid,
    todo_hash: BigDecimal,
) -> Result<usize, Error> {
    diesel::update(users_dsl::users.find(userid))
        .set(users_dsl::todo_hash.eq(todo_hash))
        .execute(connection)
        .map_err(|e| e.into())
}

fn toggle_done(
    connection: &mut PgConnection,
    userid: Uuid,
    id: Uuid,
    done: bool,
    done_time: Option<chrono::NaiveDateTime>,
) -> Result<usize, Error> {
    diesel::update(
        todos_dsl::todos
            .filter(todos_dsl::userid.eq(userid))
            .find(id),
    )
    .set((todos_dsl::done.eq(done), todos_dsl::done_time.eq(done_time)))
    .execute(connection)
    .map_err(|e| e.into())
}

fn toggle_highlight(
    connection: &mut PgConnection,
    userid: Uuid,
    id: Uuid,
    highlight: bool,
) -> Result<usize, Error> {
    diesel::update(
        todos_dsl::todos
            .filter(todos_dsl::userid.eq(userid))
            .find(id),
    )
    .set(todos_dsl::highlight.eq(highlight))
    .execute(connection)
    .map_err(|e| e.into())
}

fn delete(connection: &mut PgConnection, userid: Uuid, id: Uuid) -> Result<usize, Error> {
    diesel::delete(
        todos_dsl::todos
            .filter(todos_dsl::userid.eq(userid))
            .find(id),
    )
    .execute(connection)
    .map_err(|e| e.into())
}

fn create_todo(connection: &mut PgConnection, todo: Todo) -> Result<usize, Error> {
    // Note userid in Todo is set on server, so this is always safe
    diesel::insert_into(schema::todos::table)
        .values(&todo)
        .execute(connection)
        .map_err(|e| e.into())
}

fn edit_todo(
    connection: &mut PgConnection,
    userid: Uuid,
    id: Uuid,
    title: String,
    deadline: Option<chrono::NaiveDateTime>,
    hide_until_done: bool,
) -> Result<usize, Error> {
    diesel::update(
        todos_dsl::todos
            .filter(todos_dsl::userid.eq(userid))
            .find(id),
    )
    .set((
        todos_dsl::title.eq(title),
        todos_dsl::deadline.eq(deadline),
        todos_dsl::hide_until_done.eq(hide_until_done),
    ))
    .execute(connection)
    .map_err(|e| e.into())
}

fn delete_repeat(connection: &mut PgConnection, userid: Uuid, id: Uuid) -> Result<usize, Error> {
    // todos.repeat_id is ON DELETE SET NULL: occurrences already materialised
    // are real outstanding tasks, so they stay, they just leave the series
    diesel::delete(
        repeats_dsl::repeats
            .filter(repeats_dsl::userid.eq(userid))
            .find(id),
    )
    .execute(connection)
    .map_err(|e| e.into())
}

/// A schedule the client asked us to store. Validated before it reaches the
/// database because the generation loop runs off it unattended.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct RepeatSpec {
    pub title: String,
    pub every_n: i32,
    pub every_unit: String,
    pub weekdays: Option<String>,
    pub time_of_day: i32,
    pub timezone: String,
    pub start_date: chrono::NaiveDate,
}

impl RepeatSpec {
    fn validate(&self) -> Result<(), Error> {
        if !matches!(self.every_unit.as_str(), "day" | "week" | "month" | "year") {
            return Err(anyhow::anyhow!("unknown repeat unit {:?}", self.every_unit));
        }
        if !(1..=999).contains(&self.every_n) {
            return Err(anyhow::anyhow!("repeat interval {} out of range", self.every_n));
        }
        if !(0..24 * 60).contains(&self.time_of_day) {
            return Err(anyhow::anyhow!("time of day {} out of range", self.time_of_day));
        }
        if self.timezone.len() > 64 || self.timezone.parse::<chrono_tz::Tz>().is_err() {
            return Err(anyhow::anyhow!("unknown timezone {:?}", self.timezone));
        }
        if let Some(w) = &self.weekdays {
            if w.len() > 16 || !w.split(',').all(|d| matches!(d, "0" | "1" | "2" | "3" | "4" | "5" | "6")) {
                return Err(anyhow::anyhow!("bad weekday list {:?}", w));
            }
        }
        Ok(())
    }
}

fn create_repeat(
    connection: &mut PgConnection,
    userid: Uuid,
    id: Uuid,
    spec: RepeatSpec,
    create_time: chrono::NaiveDateTime,
    now: chrono::NaiveDateTime,
) -> Result<usize, Error> {
    spec.validate()?;
    let repeat = Repeat {
        id,
        userid,
        title: spec.title,
        every_n: spec.every_n,
        every_unit: spec.every_unit,
        weekdays: spec.weekdays,
        time_of_day: spec.time_of_day,
        timezone: spec.timezone,
        start_date: spec.start_date,
        // start from now, so a schedule anchored in the past doesn't
        // immediately materialise its whole backlog
        last_generated: now,
        create_time,
    };
    diesel::insert_into(schema::repeats::table)
        .values(&repeat)
        .execute(connection)
        .map_err(|e| e.into())
}

fn edit_repeat(
    connection: &mut PgConnection,
    userid: Uuid,
    id: Uuid,
    spec: RepeatSpec,
    now: chrono::NaiveDateTime,
) -> Result<usize, Error> {
    spec.validate()?;
    diesel::update(
        repeats_dsl::repeats
            .filter(repeats_dsl::userid.eq(userid))
            .find(id),
    )
    .set((
        repeats_dsl::title.eq(spec.title),
        repeats_dsl::every_n.eq(spec.every_n),
        repeats_dsl::every_unit.eq(spec.every_unit),
        repeats_dsl::weekdays.eq(spec.weekdays),
        repeats_dsl::time_of_day.eq(spec.time_of_day),
        repeats_dsl::timezone.eq(spec.timezone),
        repeats_dsl::start_date.eq(spec.start_date),
        // the shape changed, so don't backfill against the old one
        repeats_dsl::last_generated.eq(now),
    ))
    .execute(connection)
    .map_err(|e| e.into())
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(tag = "type", content = "payload")]
#[allow(non_camel_case_types)]
pub enum UpdateAction {
    TOGGLE_DONE {
        id: Uuid,
        done: bool,
        done_time: Option<chrono::DateTime<chrono::Utc>>,
        action_id: Uuid,
    },
    TOGGLE_HIGHLIGHT {
        id: Uuid,
        highlight: bool,
        action_id: Uuid,
    },
    CREATE_TODO {
        id: Uuid,
        title: String,
        deadline: Option<chrono::DateTime<chrono::Utc>>,
        done: bool,
        done_time: Option<chrono::DateTime<chrono::Utc>>,
        create_time: chrono::DateTime<chrono::Utc>,
        hide_until_done: bool,
        highlight: bool,
        action_id: Uuid,
    },
    EDIT_TODO {
        id: Uuid,
        title: String,
        deadline: Option<chrono::DateTime<chrono::Utc>>,
        hide_until_done: bool,
        action_id: Uuid,
    },
    DELETE_TODO {
        id: Uuid,
        action_id: Uuid,
    },
    CREATE_REPEAT {
        id: Uuid,
        #[serde(flatten)]
        spec: RepeatSpec,
        create_time: chrono::DateTime<chrono::Utc>,
        action_id: Uuid,
    },
    EDIT_REPEAT {
        id: Uuid,
        #[serde(flatten)]
        spec: RepeatSpec,
        action_id: Uuid,
    },
    DELETE_REPEAT {
        id: Uuid,
        action_id: Uuid,
    },
}

pub fn update_batch(pool: &DbPool, userid: Uuid, actions: Vec<UpdateAction>) -> Result<u64, Error> {
    let conn = &mut pool.get()?;

    if !actions.is_empty() {
        conn.transaction(|conn| apply_batch(conn, userid, actions))
    } else {
        get_todo_hash(conn, userid)
    }
}

fn apply_batch(
    conn: &mut PgConnection,
    userid: Uuid,
    actions: Vec<UpdateAction>,
) -> Result<u64, Error> {
    {
        let now = chrono::Utc::now().naive_utc();
        for action in actions {
            let result = match action.clone() {
                // note clone is only so we can print in error message
                UpdateAction::CREATE_TODO {
                    id,
                    title,
                    deadline,
                    done,
                    done_time,
                    create_time,
                    hide_until_done,
                    highlight,
                    ..
                } => {
                    let todo = Todo {
                        id,
                        userid,
                        title,
                        deadline: deadline.map(|date| date.naive_utc()),
                        done,
                        done_time: done_time.map(|date| date.naive_utc()),
                        create_time: create_time.naive_utc(),
                        hide_until_done,
                        highlight,
                        repeat_id: None,
                    };
                    create_todo(conn, todo)
                }
                UpdateAction::EDIT_TODO {
                    id,
                    title,
                    deadline,
                    hide_until_done,
                    ..
                } => edit_todo(
                    conn,
                    userid,
                    id,
                    title,
                    deadline.map(|date| date.naive_utc()),
                    hide_until_done,
                ),
                UpdateAction::TOGGLE_DONE {
                    id,
                    done,
                    done_time,
                    ..
                } => toggle_done(conn, userid, id, done, done_time.map(|date| date.naive_utc())),
                UpdateAction::TOGGLE_HIGHLIGHT { id, highlight, .. } => {
                    toggle_highlight(conn, userid, id, highlight)
                }
                UpdateAction::DELETE_TODO { id, .. } => delete(conn, userid, id),
                UpdateAction::CREATE_REPEAT {
                    id,
                    spec,
                    create_time,
                    ..
                } => create_repeat(conn, userid, id, spec, create_time.naive_utc(), now),
                UpdateAction::EDIT_REPEAT { id, spec, .. } => {
                    edit_repeat(conn, userid, id, spec, now)
                }
                UpdateAction::DELETE_REPEAT { id, .. } => delete_repeat(conn, userid, id),
            };
            if let Err(e) = result {
                println!(
                    "[RUST] Database error while performing update {:?}: {}",
                    action, e
                );
            }
        }
        let hash = refresh_hash(conn, userid)?;
        println!("[RUST] New hash {} for user {}", hash, userid);
        Ok(hash)
    }
}

pub fn get_todos(pool: &DbPool, userid: Uuid) -> Result<(Vec<Todo>, Vec<Repeat>), Error> {
    let conn = &mut pool.get()?;
    Ok((todos_query(conn, userid)?, repeats_query(conn, userid)?))
}

/// The id an occurrence of `repeat_id` due at `at` will always have, so that
/// generating the same window twice - a retry, an overlapping tick - inserts
/// it once.
fn occurrence_id(repeat_id: Uuid, at: chrono::NaiveDateTime) -> Uuid {
    Uuid::new_v5(&repeat_id, at.and_utc().timestamp().to_string().as_bytes())
}

/// Materialise every occurrence that has fallen due since each schedule was
/// last generated. Nothing is created ahead of its time, which is what keeps
/// repeats out of the upcoming list.
pub fn generate_occurrences(pool: &DbPool, now: chrono::NaiveDateTime) -> Result<usize, Error> {
    let conn = &mut pool.get()?;
    let due: Vec<Repeat> = repeats_dsl::repeats
        .filter(repeats_dsl::last_generated.lt(now))
        .load::<Repeat>(conn)?;

    let mut created = 0;
    for repeat in due {
        let schedule = match Schedule::from_repeat(&repeat) {
            Ok(s) => s,
            Err(e) => {
                println!("[RUST] Skipping unusable repeat {}: {}", repeat.id, e);
                continue;
            }
        };
        let occurrences = schedule.occurrences(repeat.last_generated, now, MAX_PER_RUN);
        // if we hit the cap, only claim as far as we actually got: the rest
        // is picked up on the next tick rather than silently skipped
        let watermark = if occurrences.len() >= MAX_PER_RUN {
            occurrences[occurrences.len() - 1]
        } else {
            now
        };

        let result = conn.transaction::<usize, Error, _>(|conn| {
            let mut n = 0;
            for at in &occurrences {
                let todo = Todo {
                    id: occurrence_id(repeat.id, *at),
                    userid: repeat.userid,
                    title: repeat.title.clone(),
                    deadline: Some(*at),
                    done: false,
                    done_time: None,
                    create_time: *at,
                    // an occurrence is due the moment it exists, so it belongs
                    // in the due list however the schedule was set up
                    hide_until_done: false,
                    highlight: false,
                    repeat_id: Some(repeat.id),
                };
                n += diesel::insert_into(schema::todos::table)
                    .values(&todo)
                    .on_conflict(todos_dsl::id)
                    .do_nothing()
                    .execute(conn)?;
            }
            diesel::update(repeats_dsl::repeats.find(repeat.id))
                .set(repeats_dsl::last_generated.eq(watermark))
                .execute(conn)?;
            if n > 0 {
                refresh_hash(conn, repeat.userid)?;
            }
            Ok(n)
        });

        match result {
            Ok(n) => {
                if n > 0 {
                    println!(
                        "[RUST] Generated {} occurrence(s) of \"{}\" for user {}",
                        n, repeat.title, repeat.userid
                    );
                }
                created += n;
            }
            Err(e) => println!("[RUST] Error {:?} generating repeat {}", e, repeat.id),
        }
    }
    Ok(created)
}

pub fn get_user(pool: &DbPool, username: &str) -> Result<Option<User>, Error> {
    let conn = &mut pool.get()?;
    Ok(users_dsl::users
        .filter(users_dsl::username.eq(username))
        .first::<User>(conn)
        .optional()?)
}

pub fn signup(pool: &DbPool, user: User) -> Result<(), Error> {
    let conn = &mut pool.get()?;
    diesel::insert_into(schema::users::table)
        .values(&user)
        .execute(conn)?;
    Ok(())
}

pub fn subscribe(pool: &DbPool, sub: Subscription) -> Result<(), Error> {
    let conn = &mut pool.get()?;
    diesel::insert_into(schema::subscriptions::table)
        .values(&sub)
        .on_conflict(subscriptions_dsl::endpoint)
        .do_update()
        .set(&sub)
        .execute(conn)?;
    // only allow notifications from one account per device
    // note attacker who obtained user's subscription endpoint could overwrite the subscription
    // but can't get alerts for any account other than their own
    Ok(())
}

pub fn unsubscribe(pool: &DbPool, userid: Uuid, endpoint: String) -> Result<(), Error> {
    let conn = &mut pool.get()?;
    diesel::delete(
        subscriptions_dsl::subscriptions
            .filter(subscriptions_dsl::userid.eq(userid))
            .find(endpoint),
    )
    .execute(conn)?;
    Ok(())
}

pub fn get_last_notify(pool: &DbPool) -> Result<chrono::NaiveDateTime, Error> {
    let conn = &mut pool.get()?;
    schema::push_state::dsl::push_state
        .select(schema::push_state::dsl::last_notify)
        .first(conn)
        .map_err(|e| e.into())
}

/// Fetch the todos to notify for deadlines in (since, until] and advance the
/// persisted watermark to `until` in the same transaction, so a crash between
/// the two can't skip a window.
pub fn take_notifications(
    pool: &DbPool,
    since: chrono::NaiveDateTime,
    until: chrono::NaiveDateTime,
) -> Result<Vec<(Todo, Subscription)>, Error> {
    let conn = &mut pool.get()?;
    conn.transaction(|conn| {
        diesel::update(schema::push_state::dsl::push_state)
            .set(schema::push_state::dsl::last_notify.eq(until))
            .execute(conn)?;
        todos_dsl::todos
            .filter(
                todos_dsl::deadline
                    .between(since, until)
                    .and(todos_dsl::done.eq(false)),
            )
            .inner_join(
                subscriptions_dsl::subscriptions
                    .on(todos_dsl::userid.eq(subscriptions_dsl::userid)),
            )
            .load::<(Todo, Subscription)>(conn)
            .map_err(|e| e.into())
    })
}
