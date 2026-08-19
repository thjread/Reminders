//! When a repeating schedule falls due.
//!
//! The frontend mirrors this in `models/repeat.ts` so it can show the next
//! occurrence without a round trip; the two are kept in step by the same kind
//! of cross-check as the todo-list hash.
//!
//! All stepping happens on local dates in the schedule's own timezone, and
//! only the final instant is converted to UTC. That is what keeps "5pm on
//! Fridays" at 5pm across a daylight saving change.

use anyhow::{anyhow, Error};
use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, TimeZone};
use chrono_tz::Tz;

use crate::models::Repeat;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unit {
    Day,
    Week,
    Month,
    Year,
}

impl Unit {
    pub fn parse(s: &str) -> Option<Unit> {
        match s {
            "day" => Some(Unit::Day),
            "week" => Some(Unit::Week),
            "month" => Some(Unit::Month),
            "year" => Some(Unit::Year),
            _ => None,
        }
    }
}

pub struct Schedule {
    unit: Unit,
    every_n: i64,
    /// 0 = Sunday, sorted, deduplicated; only used when unit is Week
    weekdays: Vec<i64>,
    time_of_day: u32,
    tz: Tz,
    start: NaiveDate,
}

/// Never emit more than this from one call, so a schedule whose watermark has
/// fallen a long way behind catches up over several ticks rather than
/// inserting thousands of rows at once.
pub const MAX_PER_RUN: usize = 50;

impl Schedule {
    pub fn from_repeat(r: &Repeat) -> Result<Schedule, Error> {
        let unit = Unit::parse(&r.every_unit)
            .ok_or_else(|| anyhow!("unknown repeat unit {:?}", r.every_unit))?;
        if r.every_n < 1 {
            return Err(anyhow!("repeat interval {} is not positive", r.every_n));
        }
        if !(0..24 * 60).contains(&r.time_of_day) {
            return Err(anyhow!("time of day {} out of range", r.time_of_day));
        }
        let mut weekdays: Vec<i64> = match (&r.weekdays, unit) {
            (Some(w), Unit::Week) => w
                .split(',')
                .filter(|s| !s.is_empty())
                .map(|s| s.parse::<i64>().map_err(Error::from))
                .collect::<Result<Vec<_>, _>>()?,
            _ => Vec::new(),
        };
        weekdays.retain(|d| (0..7).contains(d));
        weekdays.sort_unstable();
        weekdays.dedup();

        Ok(Schedule {
            unit,
            every_n: r.every_n as i64,
            weekdays,
            time_of_day: r.time_of_day as u32,
            // an unknown zone shouldn't stop the schedule running
            tz: r.timezone.parse().unwrap_or(chrono_tz::UTC),
            start: r.start_date,
        })
    }

    /// Occurrences falling in (after, until], as UTC naive datetimes.
    pub fn occurrences(
        &self,
        after: NaiveDateTime,
        until: NaiveDateTime,
        limit: usize,
    ) -> Vec<NaiveDateTime> {
        let mut out = Vec::new();
        if until <= after {
            return out;
        }
        // start a little before where `after` lands, so nothing on the
        // boundary is missed, then walk forward
        let mut index = (self.index_at(after) - 2).max(0);
        // each index yields one date, except a weekday set which yields one
        // per selected day, so allow enough steps to walk past `until`
        let mut steps_past_until = 0;
        while out.len() < limit && steps_past_until < 8 {
            let mut any_before_until = false;
            for date in self.dates_at(index) {
                if date < self.start {
                    continue;
                }
                let instant = match self.to_utc(date) {
                    Some(i) => i,
                    None => continue,
                };
                if instant > until {
                    continue;
                }
                any_before_until = true;
                if instant > after {
                    out.push(instant);
                    if out.len() >= limit {
                        break;
                    }
                }
            }
            if !any_before_until {
                steps_past_until += 1;
            }
            index += 1;
        }
        out.sort_unstable();
        out
    }

    /// The dates produced by the `index`th turn of the schedule. Every unit
    /// but a weekday set produces exactly one.
    fn dates_at(&self, index: i64) -> Vec<NaiveDate> {
        match self.unit {
            Unit::Day => vec![self.start + Duration::days(index * self.every_n)],
            Unit::Week if self.weekdays.is_empty() => {
                vec![self.start + Duration::days(index * self.every_n * 7)]
            }
            Unit::Week => {
                // the schedule's weeks run from the Sunday of the start week,
                // every_n weeks apart; within each, the selected days
                let week_start = self.start - Duration::days(self.start.weekday().num_days_from_sunday() as i64)
                    + Duration::days(index * self.every_n * 7);
                self.weekdays
                    .iter()
                    .map(|d| week_start + Duration::days(*d))
                    .collect()
            }
            Unit::Month => vec![add_months(self.start, index * self.every_n)],
            Unit::Year => vec![add_months(self.start, index * self.every_n * 12)],
        }
    }

    /// Roughly which index covers `instant`; callers step back a little from
    /// this rather than trusting it exactly.
    fn index_at(&self, instant: NaiveDateTime) -> i64 {
        let date = self.tz.from_utc_datetime(&instant).date_naive();
        match self.unit {
            Unit::Day => (date - self.start).num_days() / self.every_n,
            Unit::Week => (date - self.start).num_days() / (self.every_n * 7),
            Unit::Month => months_between(self.start, date) / self.every_n,
            Unit::Year => months_between(self.start, date) / (self.every_n * 12),
        }
    }

    fn to_utc(&self, date: NaiveDate) -> Option<NaiveDateTime> {
        let local = date.and_hms_opt(self.time_of_day / 60, self.time_of_day % 60, 0)?;
        self.tz
            .from_local_datetime(&local)
            .earliest()
            // the wall clock time doesn't exist on a spring-forward day: take
            // the first instant after the gap rather than skipping the day
            .or_else(|| {
                self.tz
                    .from_local_datetime(&(local + Duration::hours(1)))
                    .earliest()
            })
            .map(|t| t.naive_utc())
    }
}

fn months_between(from: NaiveDate, to: NaiveDate) -> i64 {
    (to.year() as i64 - from.year() as i64) * 12 + (to.month() as i64 - from.month() as i64)
}

/// Keeps the day of the month where it can, clamping to the end of shorter
/// months so a monthly schedule on the 31st doesn't skip February.
fn add_months(date: NaiveDate, months: i64) -> NaiveDate {
    let total = (date.year() as i64) * 12 + (date.month() as i64 - 1) + months;
    let year = total.div_euclid(12) as i32;
    let month = total.rem_euclid(12) as u32 + 1;
    let last = days_in_month(year, month);
    NaiveDate::from_ymd_opt(year, month, date.day().min(last))
        .unwrap_or(date)
}

fn days_in_month(year: i32, month: u32) -> u32 {
    let (next_year, next_month) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    NaiveDate::from_ymd_opt(next_year, next_month, 1)
        .and_then(|d| d.pred_opt())
        .map(|d| d.day())
        .unwrap_or(28)
}
