//! Ovals over the photo that a finger moves, stretches and turns, such as the focus points of a focus blur. One oval is selected and shows its edge
//! and its handles: its line, which resizes it, dots on the edge that stretch and turn it, and dots inside it that say how far in its inner oval is. Every oval shows its middle.
//!
//! An oval can also be shown as a band, such as the sharp strip of a miniature look: see [`EllipseHandles::band`].

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use vessel::prelude::*;

use crate::components::handles::{HandleShape, handle_lines, reach};
use crate::components::overlay_lines::{Line, Overlay, SHADOW, WHITE, circle, through};
use crate::components::{camera::Camera, image_preview::ImagePreview};

/// The numbers that describe one oval: see [`EllipseHandles`].
const VALUES: usize = 7;
/// The handles the selected oval has besides its middle: four on its edge and then four on its inner oval, each in the order right, down, left, up of
/// an oval that is not turned.
const DOTS: usize = 8;
/// The handle after the dots: the ring round the middle, which a finger drags down to raise the oval's level and up to lower it. Its knob shows the level.
const KNOB: usize = DOTS + 1;
/// The line of the oval itself, anywhere between its dots, which resizes it. It has no child of its own.
const EDGE: usize = KNOB + 1;
/// The dashed outer lines of a band, either of them. Its solid inner lines are taken as [`EDGE`].
const OUTER: usize = EDGE + 1;
/// The dots of a band, on the middles of its two solid lines, which turn it. They are the inner dots below and above an oval's middle.
const TURNERS: [usize; 2] = [6, 8];
/// The most of its outer distance the inner lines of a band, and the inner oval, can reach.
const INNERMOST: f32 = 0.95;
/// The length of the dashes of a band's outer lines and of the gaps between them, in dp.
const DASH: f32 = 14.0;
const GAP: f32 = 10.0;
/// The radius of that ring, in dp.
const RING: f32 = 30.0;
/// How far a finger goes up or down to take the level from nothing to full, in dp.
const TRAVEL: f32 = 200.0;
/// How close a finger has to land to a handle to take it, in dp.
const GRAB: f32 = 22.0;
/// The smallest an axis of an oval can be dragged to, as shares of half the photo's shorter side, and the shortest one axis can be of the other.
const SMALLEST: f32 = 0.08;
const FLATTEST: f32 = 0.1;
/// The size of the dots on the edge and inside, as shares of a handle's.
const EDGE_DOT: f32 = 0.5;
const INNER_DOT: f32 = 0.75;
/// How many straight pieces the edge of an oval is drawn with.
const PIECES: usize = 96;

/// One oval. Places are shares of the photo; sizes are shares of half the photo's shorter side, so an oval stays an oval on any photo.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Oval {
  x: f32,
  y: f32,
  across: f32,
  down: f32,
  /// Clockwise turn in radians.
  turn: f32,
  /// The size of the inner oval as a share of the whole one.
  inner: f32,
  /// A strength from 0 to 1, shown as an arc of the ring round the middle, clockwise from the top.
  level: f32,
}

impl Oval {
  /// The place on the photo, in its pixels, that is `across` and `down` along the oval's own axes from its middle, in its size units.
  fn at(&self, p_photo: (f32, f32), p_across: f32, p_down: f32) -> (f32, f32) {
    let unit = p_photo.0.min(p_photo.1) / 2.0;
    let (sin, cos) = self.turn.sin_cos();
    (
      self.x * p_photo.0 + (p_across * cos - p_down * sin) * unit,
      self.y * p_photo.1 + (p_across * sin + p_down * cos) * unit,
    )
  }

  /// Where a handle is on the photo: 0 is the middle, then the [`DOTS`].
  fn handle(&self, p_photo: (f32, f32), p_handle: usize) -> (f32, f32) {
    if p_handle == 0 {
      return (self.x * p_photo.0, self.y * p_photo.1);
    }
    let size = if p_handle > 4 { self.inner } else { 1.0 };
    let (across, down) = [(1.0, 0.0), (0.0, 1.0), (-1.0, 0.0), (0.0, -1.0)][(p_handle - 1) % 4];
    self.at(p_photo, across * self.across * size, down * self.down * size)
  }

  /// The oval after one of its handles is dragged to `p_to`, a place on the photo in its pixels.
  fn dragged(mut self, p_photo: (f32, f32), p_handle: usize, p_to: (f32, f32)) -> Oval {
    if p_handle == 0 {
      self.x = (p_to.0 / p_photo.0).clamp(0.0, 1.0);
      self.y = (p_to.1 / p_photo.1).clamp(0.0, 1.0);
      return self;
    }
    let unit = (p_photo.0.min(p_photo.1) / 2.0).max(1.0);
    let from_middle = ((p_to.0 - self.x * p_photo.0) / unit, (p_to.1 - self.y * p_photo.1) / unit);
    let length = from_middle.0.hypot(from_middle.1);
    // The quarter turns from the oval's own x axis to the handle's side of it.
    let quarter = (p_handle - 1) % 4;
    let sideways = quarter % 2 == 0;
    if p_handle > 4 {
      let (sin, cos) = self.turn.sin_cos();
      let along = if sideways { from_middle.0 * cos + from_middle.1 * sin } else { -from_middle.0 * sin + from_middle.1 * cos };
      let outward = if quarter < 2 { along } else { -along };
      self.inner = (outward / if sideways { self.across } else { self.down }).clamp(0.0, INNERMOST);
      return self;
    }
    // An edge dot goes where the finger is: the axis it is on takes that length, and the oval turns to point it there.
    let longest_other = if sideways { self.down } else { self.across };
    let size = length.max(SMALLEST).max(longest_other * FLATTEST).min(longest_other / FLATTEST);
    if sideways {
      self.across = size;
    } else {
      self.down = size;
    }
    if length > f32::EPSILON {
      let turn = from_middle.1.atan2(from_middle.0) - quarter as f32 * std::f32::consts::FRAC_PI_2;
      self.turn = (turn + std::f32::consts::PI).rem_euclid(std::f32::consts::TAU) - std::f32::consts::PI;
    }
    self
  }

  /// The oval made bigger or smaller, keeping its shape and turn, by how much farther from its middle a finger at `p_to` is than at `p_from` (both
  /// places on the photo, in its pixels).
  fn resized(mut self, p_photo: (f32, f32), p_from: (f32, f32), p_to: (f32, f32)) -> Oval {
    let middle = self.handle(p_photo, 0);
    let length = |at: (f32, f32)| (at.0 - middle.0).hypot(at.1 - middle.1);
    let factor = (length(p_to) / length(p_from).max(1.0)).max(SMALLEST / self.across.min(self.down));
    self.across *= factor;
    self.down *= factor;
    self
  }

  /// How far a place on the photo, in its pixels, is from the middle line of the oval's band, in size units.
  fn off_middle(&self, p_photo: (f32, f32), p_at: (f32, f32)) -> f32 {
    let unit = (p_photo.0.min(p_photo.1) / 2.0).max(1.0);
    let (sin, cos) = self.turn.sin_cos();
    (-(p_at.0 - self.x * p_photo.0) * sin + (p_at.1 - self.y * p_photo.1) * cos).abs() / unit
  }

  /// The band after the dot `p_handle` of a solid line is dragged to `p_to`: it turns to point the dot there, and keeps its widths.
  fn turned(mut self, p_photo: (f32, f32), p_handle: usize, p_to: (f32, f32)) -> Oval {
    let from_middle = (p_to.0 - self.x * p_photo.0, p_to.1 - self.y * p_photo.1);
    if from_middle.0.hypot(from_middle.1) > f32::EPSILON {
      let turn = from_middle.1.atan2(from_middle.0) - ((p_handle - 1) % 4) as f32 * std::f32::consts::FRAC_PI_2;
      self.turn = (turn + std::f32::consts::PI).rem_euclid(std::f32::consts::TAU) - std::f32::consts::PI;
    }
    self
  }

  /// The band with a solid line dragged to `p_to`. The dashed lines stay, unless the solid ones reach them and push them out.
  fn sharpened(mut self, p_photo: (f32, f32), p_to: (f32, f32)) -> Oval {
    let sharp = self.off_middle(p_photo, p_to);
    self.down = self.down.max(sharp / INNERMOST);
    self.inner = sharp / self.down;
    self
  }

  /// The band with a dashed line dragged to `p_to`. The solid lines stay where they are.
  fn faded(mut self, p_photo: (f32, f32), p_to: (f32, f32)) -> Oval {
    let sharp = self.down * self.inner;
    self.down = self.off_middle(p_photo, p_to).max(sharp / INNERMOST).max(SMALLEST);
    self.inner = sharp / self.down;
    self
  }

  /// The two ends of the line of a band that is `p_down` from its middle line, long enough to cross the photo.
  fn band_line(&self, p_photo: (f32, f32), p_down: f32) -> [(f32, f32); 2] {
    let long = p_photo.0.hypot(p_photo.1) / (p_photo.0.min(p_photo.1) / 2.0).max(1.0);
    [self.at(p_photo, -long, p_down), self.at(p_photo, long, p_down)]
  }

  /// Where the knob of the ring is from the middle, in view pixels.
  fn knob(&self, p_density: f32, p_level: f32) -> (f32, f32) {
    let (sin, cos) = (p_level * std::f32::consts::TAU).sin_cos();
    (sin * RING * p_density, -cos * RING * p_density)
  }

  /// The oval with its level raised by a finger that has gone `p_down` view pixels down (lowered when it went up).
  fn raised(mut self, p_density: f32, p_down: f32) -> Oval {
    self.level = (self.level + p_down / (TRAVEL * p_density)).clamp(0.0, 1.0);
    self
  }

  fn from_values(p_values: &[f64]) -> Vec<Oval> {
    p_values
      .chunks_exact(VALUES)
      .map(|v| Oval { x: v[0] as f32, y: v[1] as f32, across: v[2] as f32, down: v[3] as f32, turn: v[4] as f32, inner: v[5] as f32, level: v[6] as f32 })
      .collect()
  }
}

/// A handle a finger has hold of.
#[derive(Clone, Copy)]
struct Held {
  oval: usize,
  handle: usize,
  /// The oval as it was when it was taken.
  start: Oval,
  /// Where the handle was in the view, and where the finger was, when it was taken, so it does not jump to the finger.
  place: (f32, f32),
  finger: (f32, f32),
}

struct Parts {
  /// Whether the ovals are shown and touched as bands.
  band: bool,
  ovals: BehaviorSubject<Vec<Oval>>,
  /// Which oval shows its edge and dots.
  selected: Arc<AtomicUsize>,
  /// Whether anything shows. Hidden ovals cannot be touched either.
  shown: Arc<AtomicBool>,
  camera: BehaviorSubject<Option<Camera>>,
  size: BehaviorSubject<(u32, u32)>,
  overscan: u32,
  density: f32,
  /// What draws the ovals, told of every change.
  overlay: Overlay,
  held: Mutex<Option<Held>>,
}

/// Where a handle of an oval is in a view of `p_view` pixels.
fn place_of(p_camera: &Camera, p_view: (u32, u32), p_density: f32, p_oval: &Oval, p_handle: usize) -> (f32, f32) {
  if p_handle == KNOB {
    let (middle, from) = (p_camera.to_view(p_oval.handle(p_camera.photo, 0), p_view), p_oval.knob(p_density, p_oval.level));
    return (middle.0 + from.0, middle.1 + from.1);
  }
  p_camera.to_view(p_oval.handle(p_camera.photo, p_handle), p_view)
}

/// How far `p_at` is from the endless line through `p_line`.
fn off_line(p_line: [(f32, f32); 2], p_at: (f32, f32)) -> f32 {
  let [from, to] = p_line;
  let along = (to.0 - from.0, to.1 - from.1);
  (along.0 * (p_at.1 - from.1) - along.1 * (p_at.0 - from.0)).abs() / along.0.hypot(along.1).max(f32::EPSILON)
}

impl Parts {
  fn view_size(&self) -> (u32, u32) {
    let size = self.size.peek();
    (size.0.saturating_sub(self.overscan * 2), size.1.saturating_sub(self.overscan * 2))
  }

  fn selected(&self) -> usize {
    self.selected.load(Ordering::Relaxed)
  }

  fn place(&self, p_camera: &Camera, p_oval: &Oval, p_handle: usize) -> (f32, f32) {
    place_of(p_camera, self.view_size(), self.density, p_oval, p_handle)
  }

  /// The handle nearest to a place in the preview that is near enough to be taken, as its oval and which of its handles it is.
  fn nearest(&self, p_at: (f32, f32)) -> Option<(usize, usize)> {
    let camera = self.camera.peek().filter(|_| self.shown.load(Ordering::Relaxed))?;
    let (ovals, selected) = (self.ovals.peek(), self.selected());
    let middles = (0..ovals.len()).map(|oval| (oval, 0));
    let dots = (1..=DOTS).filter(|handle| !self.band || TURNERS.contains(handle)).map(|handle| (selected, handle));
    middles
      .chain(dots)
      .filter_map(|(oval, handle)| {
        let (x, y) = self.place(&camera, ovals.get(oval)?, handle);
        let distance = (x - p_at.0).hypot(y - p_at.1);
        (distance <= GRAB * self.density).then_some(((oval, handle), distance))
      })
      // Of two as near, the first is taken, so a small oval can still be moved by its middle.
      .min_by(|a, b| a.1.total_cmp(&b.1))
      .map(|(found, _)| found)
      // Away from every dot, a finger on the ring, anywhere round it and outside the reach of the middle, takes the level.
      .or_else(|| {
        let (x, y) = self.place(&camera, ovals.get(selected)?, 0);
        let from_middle = (x - p_at.0).hypot(y - p_at.1);
        (from_middle > GRAB * self.density && from_middle <= (RING + GRAB) * self.density).then_some((selected, KNOB))
      })
      // And a finger on the line of the selected oval takes the whole of it.
      .or_else(|| {
        let oval = ovals.get(selected)?;
        if self.band {
          // Of the four lines, the nearest is taken, a solid one before a dashed one as near.
          return [(oval.inner, EDGE), (-oval.inner, EDGE), (1.0, OUTER), (-1.0, OUTER)]
            .into_iter()
            .map(|(share, line)| {
              let ends = oval.band_line(camera.photo, share * oval.down).map(|end| camera.to_view(end, self.view_size()));
              (line, off_line(ends, p_at))
            })
            .filter(|(_, distance)| *distance <= GRAB * self.density)
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .map(|(line, _)| (selected, line));
        }
        let on_line = (0..PIECES).any(|piece| {
          let (sin, cos) = (piece as f32 / PIECES as f32 * std::f32::consts::TAU).sin_cos();
          let (x, y) = camera.to_view(oval.at(camera.photo, cos * oval.across, sin * oval.down), self.view_size());
          (x - p_at.0).hypot(y - p_at.1) <= GRAB * self.density
        });
        on_line.then_some((selected, EDGE))
      })
  }
}

/// Ovals over the photo that a finger moves, stretches and turns, kept on the same part of the photo as it is zoomed, panned and turned. It is used the
/// way [`Handles`](crate::components::handles::Handles) is: show it on a view that reaches `overscan` pixels past the preview on every side, ask
/// `handle_at` whether a touch is its own, and read `points` as it moves.
///
/// Each oval is seven numbers: the middle `x, y` as shares of the photo, the half width and half height as shares of half the photo's shorter side, the
/// clockwise turn in radians, and the size of the inner oval as a share of the whole (0 to 0.95), and a level from 0 to 1 set by a ring round the middle.
#[derive(uniffi::Object, Component)]
pub struct EllipseHandles {
  /// The overlay itself, and not an image inside a container: only the component a view shows can show a picture that is on the GPU.
  image: Image,
  parts: Arc<Parts>,
  following: Mutex<Option<Subscription>>,
}

impl EllipseHandles {
  fn build(p_band: bool, values: Vec<f64>, selected: u32, color: Arc<abra_uniffi::Color>, density: f64) -> Arc<Self> {
    let (r, g, b, a) = color.0.rgba();
    let color = [r, g, b, a];
    assert!(!values.is_empty() && values.len() % VALUES == 0, "each oval is {VALUES} numbers");
    let density = (density as f32).max(0.1);
    let overscan = reach(density) as u32;
    let count = values.len() / VALUES;
    let ovals = BehaviorSubject::new(Oval::from_values(&values));
    let selected = Arc::new(AtomicUsize::new((selected as usize).min(count - 1)));
    let camera = BehaviorSubject::new(None::<Camera>);

    let shown = Arc::new(AtomicBool::new(true));
    let overlay = Overlay::new({
      let (ovals, selected, shown, camera) = (ovals.clone(), Arc::clone(&selected), Arc::clone(&shown), camera.clone());
      move |size| {
        let (Some(camera), ovals) = (camera.peek(), ovals.peek()) else { return Vec::new() };
        if !shown.load(Ordering::Relaxed) {
          return Vec::new();
        }
        let view = (size.0.saturating_sub(overscan * 2), size.1.saturating_sub(overscan * 2));
        let inset = |(x, y): (f32, f32)| (x + overscan as f32, y + overscan as f32);
        let at = |oval: &Oval, handle: usize| inset(place_of(&camera, view, density, oval, handle));
        let mut lines: Vec<Line> = ovals.iter().flat_map(|oval| handle_lines(HandleShape::Ring, density, at(oval, 0))).collect();
        let Some(oval) = ovals.get(selected.load(Ordering::Relaxed)) else { return lines };
        if p_band {
          let ends = |share: f32| oval.band_line(camera.photo, share * oval.down).map(|end| inset(camera.to_view(end, view)));
          for share in [oval.inner, -oval.inner] {
            lines.push(through(&ends(share), 4.0 * density, SHADOW));
            lines.push(through(&ends(share), 2.0 * density, WHITE));
          }
          for share in [1.0, -1.0] {
            let [from, to] = ends(share);
            let length = (to.0 - from.0).hypot(to.1 - from.1).max(1.0);
            let along = |far: f32| (from.0 + (to.0 - from.0) * far / length, from.1 + (to.1 - from.1) * far / length);
            // Only the dashes that can be on the view are made, so a zoomed in photo does not make thousands.
            let step = (DASH + GAP) * density;
            let middle = ((size.0 as f32 / 2.0 - from.0) * (to.0 - from.0) + (size.1 as f32 / 2.0 - from.1) * (to.1 - from.1)) / length;
            let half = (size.0 as f32).hypot(size.1 as f32) / 2.0;
            let first = ((middle - half).max(0.0) / step).floor() as u32;
            let last = ((middle + half).min(length) / step).ceil().max(0.0) as u32;
            for dash in first..last {
              let start = dash as f32 * step;
              let piece = [along(start), along((start + DASH * density).min(length))];
              lines.push(through(&piece, 4.0 * density, SHADOW));
              lines.push(through(&piece, 2.0 * density, WHITE));
            }
          }
        } else {
          let edge: Vec<(f32, f32)> = (0..=PIECES)
            .map(|piece| {
              let (sin, cos) = (piece as f32 / PIECES as f32 * std::f32::consts::TAU).sin_cos();
              inset(camera.to_view(oval.at(camera.photo, cos * oval.across, sin * oval.down), view))
            })
            .collect();
          lines.push(through(&edge, 4.0 * density, SHADOW));
          lines.push(through(&edge, 2.5 * density, color));
        }
        // The ring round the middle: all of it dark, and as much of it white as the level.
        let middle = at(oval, 0);
        lines.push(through(&circle(middle, RING * density, 1.0), 6.0 * density, SHADOW));
        if oval.level > 0.0 {
          lines.push(through(&circle(middle, RING * density, oval.level), 4.0 * density, WHITE));
        }
        for handle in (1..=KNOB).filter(|handle| !p_band || *handle == KNOB || TURNERS.contains(handle)) {
          let scale = if handle > 4 && handle <= DOTS { INNER_DOT } else { EDGE_DOT };
          lines.extend(handle_lines(HandleShape::Dot, density * scale, at(oval, handle)));
        }
        lines
      }
    });
    let image = Image::new().track(&overlay);

    let parts = Arc::new(Parts {
      band: p_band,
      ovals,
      selected,
      shown,
      camera,
      size: image.size().clone(),
      overscan,
      density,
      overlay,
      held: Mutex::new(None),
    });
    Arc::new(Self { image, parts, following: Mutex::new(None) })
  }
}

#[uniffi::export]
impl EllipseHandles {
  /// Ovals from `values`, seven numbers each, with the one at `selected` showing its handles. Its line is drawn in `color`. `density` converts dp measurements to pixels.
  ///
  /// # Panics
  /// When there are no ovals, or `values` is not seven numbers for each.
  #[uniffi::constructor]
  pub fn new(values: Vec<f64>, selected: u32, color: Arc<abra_uniffi::Color>, density: f64) -> Arc<Self> {
    Self::build(false, values, selected, color, density)
  }

  /// A band from `values`, the seven numbers of one oval, such as the sharp strip of a miniature look. The band runs along the oval's own x axis,
  /// the half height is how far its dashed outer lines are from the middle, and the inner share places its two solid lines. A finger on the
  /// middle moves it, on a solid or dashed line moves that pair, on the dot of a solid line turns it, and on the ring sets the level. The half
  /// width is kept but not used.
  ///
  /// # Panics
  /// When `values` is not seven numbers.
  #[uniffi::constructor]
  pub fn band(values: Vec<f64>, color: Arc<abra_uniffi::Color>, density: f64) -> Arc<Self> {
    assert_eq!(values.len(), VALUES, "a band is {VALUES} numbers");
    Self::build(true, values, 0, color, density)
  }
  /// How many pixels past the preview on every side the view that shows this has to reach.
  pub fn overscan(&self) -> u32 {
    self.parts.overscan
  }

  /// Makes the ovals follow `preview`. Following another view stops following the first.
  pub fn follow(&self, preview: Arc<ImagePreview>) {
    let parts = Arc::clone(&self.parts);
    let following = preview.follow_camera(move |camera| {
      parts.camera.next(Some(camera));
      parts.overlay.revisions.bump();
    });
    // The old subscription is let go outside the lock.
    let before = self.following.lock().unwrap().replace(following);
    drop(before);
  }

  /// The ovals as they are now, seven numbers each.
  pub fn points(&self) -> Vec<f64> {
    self
      .parts
      .ovals
      .peek()
      .iter()
      .flat_map(|oval| [oval.x, oval.y, oval.across, oval.down, oval.turn, oval.inner, oval.level].map(f64::from))
      .collect()
  }

  /// Puts the ovals at `values`, as when saved values come back (undo). Does nothing while a handle is held.
  ///
  /// # Panics
  /// When there are not seven numbers for each oval this was made with.
  pub fn set_points(&self, values: Vec<f64>) {
    assert_eq!(values.len(), self.parts.ovals.peek().len() * VALUES, "{VALUES} numbers for each oval");
    if self.parts.held.lock().unwrap().is_some() {
      return;
    }
    self.parts.ovals.next(Oval::from_values(&values));
    self.parts.overlay.revisions.bump();
  }

  /// The oval whose handles show.
  pub fn selected(&self) -> u32 {
    self.parts.selected() as u32
  }

  /// Shows the ovals, or hides all of them so the photo can be seen clearly. Hidden, none of them can be touched.
  pub fn set_shown(&self, shown: bool) {
    self.parts.shown.store(shown, Ordering::Relaxed);
    self.parts.overlay.revisions.bump();
  }

  /// The oval whose handle is at a place in the preview (in pixels from its top left corner), or -1 when none is near enough. Nothing is taken.
  pub fn handle_at(&self, x: f32, y: f32) -> i32 {
    self.parts.nearest((x, y)).map_or(-1, |(oval, _)| oval as i32)
  }

  /// Takes the handle at a place in the preview, if there is one near enough, selects its oval and says whether it did.
  pub fn grab(&self, x: f32, y: f32) -> bool {
    let (Some(camera), Some((oval, handle))) = (self.parts.camera.peek(), self.parts.nearest((x, y))) else { return false };
    let Some(start) = self.parts.ovals.peek().get(oval).copied() else { return false };
    // The line is taken where the finger is.
    let place = if handle == EDGE || handle == OUTER { (x, y) } else { self.parts.place(&camera, &start, handle) };
    *self.parts.held.lock().unwrap() = Some(Held { oval, handle, start, place, finger: (x, y) });
    if self.parts.selected.swap(oval, Ordering::Relaxed) != oval {
      self.parts.overlay.revisions.bump();
    }
    true
  }

  /// The oval whose handle is held, or -1 when none is.
  pub fn held(&self) -> i32 {
    self.parts.held.lock().unwrap().map_or(-1, |held| held.oval as i32)
  }

  /// Moves the held handle by how far the finger, now at a place in the preview, has gone since the handle was taken.
  pub fn drag_to(&self, x: f32, y: f32) {
    let held = *self.parts.held.lock().unwrap();
    let (Some(held), Some(camera)) = (held, self.parts.camera.peek()) else { return };
    let moved = (held.place.0 + x - held.finger.0, held.place.1 + y - held.finger.1);
    let mut ovals = self.parts.ovals.peek();
    if let Some(oval) = ovals.get_mut(held.oval) {
      let on_photo = |at| camera.to_photo(at, self.parts.view_size());
      *oval = match held.handle {
        KNOB => held.start.raised(self.parts.density, y - held.finger.1),
        EDGE if self.parts.band => held.start.sharpened(camera.photo, on_photo(moved)),
        EDGE => held.start.resized(camera.photo, on_photo(held.place), on_photo(moved)),
        OUTER => held.start.faded(camera.photo, on_photo(moved)),
        handle if self.parts.band && handle != 0 => held.start.turned(camera.photo, handle, on_photo(moved)),
        handle => oval.dragged(camera.photo, handle, on_photo(moved)),
      };
      self.parts.ovals.next(ovals);
      self.parts.overlay.revisions.bump();
    }
  }

  /// Lets the held handle go.
  pub fn end_drag(&self) {
    *self.parts.held.lock().unwrap() = None;
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  const PHOTO: (f32, f32) = (200.0, 100.0);
  const ROUND: Oval = Oval { x: 0.5, y: 0.5, across: 0.8, down: 0.8, turn: 0.0, inner: 0.5, level: 0.5 };

  fn close(p_a: f32, p_b: f32) -> bool {
    (p_a - p_b).abs() < 0.001
  }

  #[test]
  fn an_edge_dot_stretches_and_turns_the_oval_to_the_finger() {
    // The right dot is 40 pixels right of the middle (100, 50). Dragged 60 pixels straight down, that axis is 1.2 long and points down.
    let turned = ROUND.dragged(PHOTO, 1, (100.0, 110.0));
    assert!(close(turned.across, 1.2) && close(turned.down, 0.8), "{turned:?}");
    assert!(close(turned.turn, std::f32::consts::FRAC_PI_2), "{turned:?}");
    let at = turned.handle(PHOTO, 1);
    assert!(close(at.0, 100.0) && close(at.1, 110.0), "the dot is under the finger: {at:?}");
    // Every edge dot dragged onto itself changes nothing.
    for handle in 1..=DOTS {
      let same = ROUND.dragged(PHOTO, handle, ROUND.handle(PHOTO, handle));
      assert!(close(same.across, 0.8) && close(same.down, 0.8) && close(same.turn, 0.0) && close(same.inner, 0.5), "{handle}: {same:?}");
    }
  }

  #[test]
  fn an_inner_dot_sets_the_inner_oval_and_stays_inside_the_edge() {
    assert!(close(ROUND.dragged(PHOTO, 5, (130.0, 50.0)).inner, 0.75));
    assert!(close(ROUND.dragged(PHOTO, 5, (500.0, 50.0)).inner, 0.95));
    assert!(close(ROUND.dragged(PHOTO, 5, (20.0, 50.0)).inner, 0.0), "past the middle is no inner oval");
  }

  #[test]
  fn a_finger_going_up_or_down_sets_the_level_and_it_stops_at_its_ends() {
    assert!(close(ROUND.raised(2.0, 100.0).level, 0.75), "a quarter of the way down raises it");
    assert!(close(ROUND.raised(2.0, -100.0).level, 0.25), "and up lowers it");
    assert!(close(ROUND.raised(2.0, 1000.0).level, 1.0) && close(ROUND.raised(2.0, -1000.0).level, 0.0));
  }

  #[test]
  fn dragging_the_line_resizes_the_oval_and_keeps_its_shape() {
    let wide = Oval { down: 0.4, turn: 0.3, ..ROUND };
    // The finger starts 20 pixels from the middle (100, 50) and ends 30 pixels from it: half as big again.
    let bigger = wide.resized(PHOTO, (120.0, 50.0), (100.0, 80.0));
    assert!(close(bigger.across, 1.2) && close(bigger.down, 0.6) && close(bigger.turn, 0.3), "{bigger:?}");
    let tiny = wide.resized(PHOTO, (120.0, 50.0), (100.0, 50.0));
    assert!(close(tiny.down, SMALLEST) && close(tiny.across, SMALLEST * 2.0), "{tiny:?}");
  }

  #[test]
  fn the_lines_of_a_band_move_apart_from_each_other() {
    // The middle line is at y 50 and a size unit is 50 pixels: the dashed lines are 40 pixels from it and the solid ones 20.
    let wider = ROUND.sharpened(PHOTO, (10.0, 80.0));
    assert!(close(wider.down, 0.8) && close(wider.inner, 0.75), "the dashed lines stay: {wider:?}");
    let pushed = ROUND.sharpened(PHOTO, (10.0, 0.0));
    assert!(close(pushed.down * pushed.inner, 1.0) && close(pushed.inner, INNERMOST), "the solid lines push them: {pushed:?}");
    let faded = ROUND.faded(PHOTO, (150.0, 130.0));
    assert!(close(faded.down, 1.6) && close(faded.down * faded.inner, 0.4), "the solid lines stay: {faded:?}");
    let closed = ROUND.faded(PHOTO, (100.0, 50.0));
    assert!(close(closed.down * closed.inner, 0.4) && close(closed.inner, INNERMOST), "the dashed lines stop at the solid ones: {closed:?}");
  }

  #[test]
  fn the_dot_of_a_solid_line_turns_the_band_and_keeps_its_widths() {
    for handle in TURNERS {
      let same = ROUND.turned(PHOTO, handle, ROUND.handle(PHOTO, handle));
      assert!(close(same.turn, 0.0) && close(same.down, 0.8) && close(same.inner, 0.5), "{handle}: {same:?}");
    }
    // The lower dot dragged to the left of the middle is a quarter turn clockwise.
    let turned = ROUND.turned(PHOTO, 6, (40.0, 50.0));
    assert!(close(turned.turn, std::f32::consts::FRAC_PI_2) && close(turned.down, 0.8), "{turned:?}");
  }

  #[test]
  fn the_middle_moves_the_oval_and_stays_on_the_photo() {
    let moved = ROUND.dragged(PHOTO, 0, (50.0, 900.0));
    assert!(close(moved.x, 0.25) && close(moved.y, 1.0), "{moved:?}");
  }
}
