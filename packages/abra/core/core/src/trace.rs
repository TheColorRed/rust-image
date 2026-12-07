//! Optional timing output, for finding where the time of a slow job goes.
//!
//! Nothing is printed, and almost nothing is done, until an application gives the library somewhere to write with [`set_trace_sink`]: a
//! message is only made, and the clock only read, when there is a sink. A command-line tool might print to standard error; an app might
//! write to its platform's log. The library never chooses where output goes.

use std::sync::RwLock;
use std::time::{Duration, Instant};

static SINK: RwLock<Option<fn(&str)>> = RwLock::new(None);

/// Sets where timing lines are written, or turns the output off with `None`.
pub fn set_trace_sink(p_sink: Option<fn(&str)>) {
  *SINK.write().unwrap_or_else(|poisoned| poisoned.into_inner()) = p_sink;
}

/// Whether timing lines are being written.
pub fn tracing() -> bool {
  SINK.read().unwrap_or_else(|poisoned| poisoned.into_inner()).is_some()
}

/// Writes one line, made by `p_message`, when there is a sink.
pub fn trace(p_message: impl FnOnce() -> String) {
  let sink = *SINK.read().unwrap_or_else(|poisoned| poisoned.into_inner());
  if let Some(sink) = sink {
    sink(&p_message());
  }
}

/// A job being timed: when it is dropped it writes how long it took, if that was at least the least it was given. Made by [`timing`].
pub struct Timing {
  sink: fn(&str),
  started: Instant,
  least: Duration,
  label: String,
}

impl Drop for Timing {
  fn drop(&mut self) {
    let took = self.started.elapsed();
    if took >= self.least {
      (self.sink)(&format!("[abra] {} took {:.1} ms", self.label, took.as_secs_f64() * 1000.0));
    }
  }
}

/// Starts timing a job, until the value this returns is dropped. `p_label` says what it is and is only called when there is a sink, as is
/// the clock. A job faster than `p_least` is not written, so the output is the slow parts.
pub fn timing(p_least: Duration, p_label: impl FnOnce() -> String) -> Option<Timing> {
  let sink = (*SINK.read().unwrap_or_else(|poisoned| poisoned.into_inner()))?;
  Some(Timing { sink, started: Instant::now(), least: p_least, label: p_label() })
}
