//! The lines and dots of the controls laid over the photo (`Handles`, `EllipseHandles`), drawn by the GPU into a texture that goes to the screen
//! without being copied, so they keep up with a finger. Without a GPU the CPU draws the same shapes.

use std::sync::Arc;

use abra::abra_core::{Area, Fill, Image as Pixels, LineCap, Path};
use abra::drawing::prelude::fill;
use gpu_passes::{
  Backdrop, PresentOptions,
  strokes::{StrokeCanvas, StrokeStyle},
  target::TextureFrame,
};
use vessel::prelude::*;

use crate::components::frame_of;

/// The dark that goes under white, so it shows on light and dark parts of the photo alike.
pub(super) const SHADOW: [u8; 4] = [0, 0, 0, 115];
pub(super) const WHITE: [u8; 4] = [255, 255, 255, 255];

/// Segments (`x1, y1, x2, y2` in pixels) of one width and color, with round ends. A segment that ends where it starts is a dot.
pub(super) struct Line {
  segments: Vec<[f32; 4]>,
  width: f32,
  color: [u8; 4],
}

/// A line through `p_points`.
pub(super) fn through(p_points: &[(f32, f32)], p_width: f32, p_color: [u8; 4]) -> Line {
  let segments = p_points.windows(2).map(|pair| [pair[0].0, pair[0].1, pair[1].0, pair[1].1]).collect();
  Line { segments, width: p_width, color: p_color }
}

/// A filled circle.
pub(super) fn dot(p_middle: (f32, f32), p_radius: f32, p_color: [u8; 4]) -> Line {
  Line { segments: vec![[p_middle.0, p_middle.1, p_middle.0, p_middle.1]], width: p_radius * 2.0, color: p_color }
}

/// The points of a circle, clockwise from the top, as far round as `p_turns` (1 is all the way).
pub(super) fn circle(p_middle: (f32, f32), p_radius: f32, p_turns: f32) -> Vec<(f32, f32)> {
  (0..=48)
    .map(|piece| {
      let (sin, cos) = (piece as f32 / 48.0 * p_turns * std::f32::consts::TAU).sin_cos();
      (p_middle.0 + sin * p_radius, p_middle.1 - cos * p_radius)
    })
    .collect()
}

/// A filled square with sides twice `p_half`, as rows of thin lines.
pub(super) fn square(p_middle: (f32, f32), p_half: f32, p_color: [u8; 4]) -> Line {
  let rows = (p_half * 2.0).ceil().max(1.0) as u32;
  let segments = (0..=rows)
    .map(|row| {
      let y = p_middle.1 - p_half + p_half * 2.0 * row as f32 / rows as f32;
      [p_middle.0 - p_half, y, p_middle.0 + p_half, y]
    })
    .collect();
  Line { segments, width: 1.5, color: p_color }
}

/// The lines drawn by the CPU, for a device with no GPU.
pub(super) fn painted(p_lines: &[Line], p_size: (u32, u32)) -> Pixels {
  let mut image = Pixels::new(p_size.0, p_size.1);
  for line in p_lines {
    let mut path = Path::new();
    let mut at = None;
    for &[x1, y1, x2, y2] in &line.segments {
      if (x1, y1) == (x2, y2) {
        fill(Area::circle((x1, y1), line.width / 2.0), Fill::solid(line.color)).apply(&mut image);
        continue;
      }
      if at != Some((x1, y1)) {
        path.move_to((x1, y1));
      }
      path.line_to((x2, y2));
      at = Some((x2, y2));
    }
    if at.is_some() {
      fill(path.stroke(line.width).with_cap(LineCap::Round), Fill::solid(line.color)).apply(&mut image);
    }
  }
  image
}

/// A picture the size of its view with the lines `paint` gives for that size, drawn again when `revisions` is bumped. `paint` must not hold what
/// holds the overlay, or neither would be freed. The `Image` that tracks this must be what the view shows: a GPU picture in a child draws nothing.
#[derive(Clone)]
pub(super) struct Overlay {
  pub(super) revisions: Arc<Revisions>,
  pub(super) paint: Arc<dyn Fn((u32, u32)) -> Vec<Line> + Send + Sync>,
}

impl Overlay {
  pub(super) fn new(p_paint: impl Fn((u32, u32)) -> Vec<Line> + Send + Sync + 'static) -> Overlay {
    Overlay { revisions: Revisions::new(), paint: Arc::new(p_paint) }
  }

  fn frame(&self, p_size: (u32, u32), p_canvas: &mut Option<StrokeCanvas>) -> Option<RenderedFrame> {
    if p_size.0 == 0 || p_size.1 == 0 {
      return None;
    }
    let lines = (self.paint)(p_size);
    let Some(context) = gpu::context() else {
      return Some(RenderedFrame::Pixels(Arc::new(frame_of(&painted(&lines, p_size)))));
    };
    if p_canvas.as_ref().is_none_or(|canvas| canvas.size() != p_size) {
      *p_canvas = Some(StrokeCanvas::new(context, p_size.0, p_size.1));
    }
    let canvas = p_canvas.as_ref()?;
    // The canvas keeps the larger of what is there and what is drawn, so the order does not matter and all of one style is drawn at once.
    let mut styles: Vec<(f32, [u8; 4], Vec<[f32; 4]>)> = Vec::new();
    for line in lines {
      match styles.iter_mut().find(|(width, color, _)| *width == line.width && *color == line.color) {
        Some((_, _, segments)) => segments.extend(line.segments),
        None => styles.push((line.width, line.color, line.segments)),
      }
    }
    let strokes: Vec<(&[[f32; 4]], StrokeStyle)> = styles
      .iter()
      .map(|(width, color, segments)| {
        let color = color.map(|channel| f32::from(channel) / 255.0);
        (segments.as_slice(), StrokeStyle { radius: width / 2.0, edge: 1.0, color })
      })
      .collect();
    // In one submission, so a frame is never shown cleared or half drawn.
    canvas.replace(&strokes);
    let present = PresentOptions::default().with_backdrop(Backdrop::None).with_outside([0.0; 4]);
    Some(RenderedFrame::Gpu(Arc::new(TextureFrame::new(context, canvas.texture().clone()).with_present_options(present))))
  }
}

impl Trackable for Overlay {
  fn pictures(&self, size: &BehaviorSubject<(u32, u32)>, _viewport: &BehaviorSubject<Viewport>, _rotation: &BehaviorSubject<f32>) -> Subject<Picture> {
    let overlay = self.clone();
    let revisions = Arc::clone(&self.revisions);
    let mut canvas: Option<StrokeCanvas> = None;
    let renderer = Offscreen::tracking(size, move || revisions.version(), || false, move |size| overlay.frame(*size, &mut canvas));
    self.revisions.attach(&renderer);
    renderer.map(|frame| Picture::from(frame))
  }
}
