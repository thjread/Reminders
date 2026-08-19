use bigdecimal::BigDecimal;
use chrono::NaiveDateTime;
use diesel::prelude::*;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::schema::repeats;
use super::schema::subscriptions;
use super::schema::todos;
use super::schema::users;

#[derive(Debug, Serialize, Insertable, Deserialize, Queryable)]
#[diesel(table_name = todos)]
pub struct Todo {
    pub id: Uuid,
    pub userid: Uuid,
    pub title: String,
    pub deadline: Option<NaiveDateTime>,
    pub done: bool,
    pub done_time: Option<NaiveDateTime>,
    pub create_time: NaiveDateTime,
    pub hide_until_done: bool,
    pub highlight: bool,
    /// The schedule this todo was materialised from, if any
    pub repeat_id: Option<Uuid>,
}

/// A repeating schedule. Produces todos as each occurrence falls due; see
/// schedule.rs for the stepping, which the frontend mirrors in repeat.ts.
#[derive(Debug, Serialize, Insertable, Deserialize, Queryable, AsChangeset, Clone)]
#[diesel(table_name = repeats)]
pub struct Repeat {
    pub id: Uuid,
    pub userid: Uuid,
    pub title: String,
    pub every_n: i32,
    pub every_unit: String,
    /// comma separated, 0 = Sunday; only set when every_unit is "week"
    pub weekdays: Option<String>,
    /// minutes since midnight, in `timezone`
    pub time_of_day: i32,
    pub timezone: String,
    pub start_date: chrono::NaiveDate,
    pub last_generated: NaiveDateTime,
    pub create_time: NaiveDateTime,
}

#[derive(Debug, Insertable, Queryable)]
#[diesel(table_name = users)]
pub struct User {
    pub userid: Uuid,
    pub username: String,
    pub hash: String,
    pub signup: NaiveDateTime,
    pub todo_hash: BigDecimal,
}

#[derive(Debug, Serialize, Insertable, Deserialize, Queryable, AsChangeset)]
#[diesel(table_name = subscriptions)]
pub struct Subscription {
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
    pub userid: Uuid,
}
