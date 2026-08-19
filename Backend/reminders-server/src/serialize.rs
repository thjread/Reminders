use std::fmt;
use twox_hash::XxHash32;
use std::hash::Hasher;

use crate::models::*;

#[derive(Debug)]
pub struct Hash(pub u64);

struct Fmt<F>(pub F) where F: Fn(&mut fmt::Formatter) -> fmt::Result;

impl<F> fmt::Display for Fmt<F>
where F: Fn(&mut fmt::Formatter) -> fmt::Result
{
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        (self.0)(f)
    }
}

fn serialize_todo(t: &Todo, f: &mut fmt::Formatter) -> fmt::Result {
    write!(f, "[id]:{},\n[title]:\"{}\",\n[deadline]:{:?},\n[done]:{},\n[done_time]:{:?},\n[create_time]:{:?},\n[hide_until_done]:{},\n[highlight]:{},\n[repeat_id]:{:?},\n", t.id, t.title, t.deadline.map(|d| d.and_utc().timestamp()), t.done, t.done_time.map(|d| d.and_utc().timestamp()), t.create_time.and_utc().timestamp(), t.hide_until_done, t.highlight, t.repeat_id.map(|i| i.to_string()))// escape newlines in title?
}

// last_generated is deliberately absent: it is the server's own bookkeeping,
// it moves on every tick, and the client neither sees nor could predict it
fn serialize_repeat(r: &Repeat, f: &mut fmt::Formatter) -> fmt::Result {
    write!(f, "[id]:{},\n[title]:\"{}\",\n[every_n]:{},\n[every_unit]:\"{}\",\n[weekdays]:{:?},\n[time_of_day]:{},\n[timezone]:\"{}\",\n[start_date]:\"{}\",\n[create_time]:{:?},\n", r.id, r.title, r.every_n, r.every_unit, r.weekdays, r.time_of_day, r.timezone, r.start_date.format("%Y-%m-%d"), r.create_time.and_utc().timestamp())
}

fn serialize_all(todos: &[Todo], repeats: &[Repeat], f: &mut fmt::Formatter) -> fmt::Result {
    for t in todos {
        writeln!(f, "[")?;
        serialize_todo(t, f)?;
        writeln!(f, "]")?;
    }
    for r in repeats {
        writeln!(f, "{{")?;
        serialize_repeat(r, f)?;
        writeln!(f, "}}")?;
    }
    write!(f, "")
}

fn serialize(todos: &[Todo], repeats: &[Repeat]) -> String {
    format!("{}", Fmt(|f| serialize_all(todos, repeats, f)))
}

// Todos and repeats must each be sorted by id
pub fn hash(todos: &[Todo], repeats: &[Repeat]) -> Hash {
    let s = serialize(todos, repeats);
    let mut h = XxHash32::with_seed(42);
    h.write(s.as_bytes());
    Hash(h.finish())
}
