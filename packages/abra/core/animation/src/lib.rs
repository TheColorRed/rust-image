//! Things that change over time. Where a thing is at a moment of its life, worked out for thousands of things at once, so that a caller (an
//! effect, a preview, a program on a server or code across a language boundary) does not pay for each one by itself.
//!
//! Nothing here knows about pictures: it works out numbers. What draws them lives in the crates that draw.

mod ensemble;
mod impulse;
mod motion;
mod schedule;

pub use ensemble::{Ensemble, EnsembleOptions, Frame, HISTORY_FIELDS, HistoryRun, LIFETIME_STEPS, MEMBER_FIELDS, POSE_FIELDS, PoseNoise, PoseRun, SpeedResponse};
pub use impulse::Impulse;
pub use motion::{MOVER_FIELDS, MOVER_VALUES, Motion, Mover, MoverPicks};
pub use schedule::Schedule;
