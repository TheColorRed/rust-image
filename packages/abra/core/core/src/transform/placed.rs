//! A picture put over another scaled and turned about a point of its own: the picture on the CPU ([`placed_picture`]), and the one GPU
//! pass that blends it in without making that picture first ([`placed_blend_pass`]).

use crate::image::gpu::{GpuPass, Hardware};
use crate::image::image_ext::ImageExt;
use crate::image::levels::level_size;
use crate::{Channels, Image, ResizeTarget, Size, TransformAlgorithm, transform};

const PLACED_BLEND_SHADER: &str = concat!(
  include_str!("../combine/blend_modes.wgsl"),
  include_str!("./sampling_top.wgsl"),
  include_str!("./sampling.wgsl"),
  include_str!("../combine/blend_placed.wgsl"),
);

/// Where a picture is laid over another: the point of the picture (its middle, for a canvas) that goes at a point of the other one, and the
/// scale and the turn about that point. A turn is in degrees and positive turns clockwise.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Placement {
  /// The point of the picture that is the centre of the scale and the turn, in the picture's own pixels (the edge of the first pixel is 0).
  pub middle_in_picture: (f32, f32),
  /// Where that point goes in the picture it is laid over, in its pixels.
  pub middle_in_base: (f32, f32),
  /// How much the picture is scaled about its middle.
  pub scale: f32,
  /// How far the picture is turned about its middle, in degrees.
  pub rotation: f32,
}

impl Placement {
  /// The algorithm a placement is sampled with: Lanczos for a shrink, which looks at enough pixels to keep it smooth, and bicubic otherwise.
  pub(crate) fn algorithm(&self) -> TransformAlgorithm {
    if self.scale < 1.0 { TransformAlgorithm::Lanczos } else { TransformAlgorithm::Bicubic }
  }

  /// Where the corners of a picture of `p_size` land in the picture it is laid over: top left, top right, bottom right, bottom left.
  pub(crate) fn corners(&self, p_size: (u32, u32)) -> [(f32, f32); 4] {
    let (sin, cos) = self.rotation.to_radians().sin_cos();
    let (width, height) = (p_size.0 as f32, p_size.1 as f32);
    [(0.0, 0.0), (width, 0.0), (width, height), (0.0, height)].map(|(x, y)| {
      let (dx, dy) = ((x - self.middle_in_picture.0) * self.scale, (y - self.middle_in_picture.1) * self.scale);
      (self.middle_in_base.0 + dx * cos - dy * sin, self.middle_in_base.1 + dx * sin + dy * cos)
    })
  }
}

/// `p_picture` scaled by `p_scale` and turned by `p_rotation` degrees about `p_middle` (a point of the picture, in its pixels), as a new
/// picture that grows to hold the turned corners, and where the point is in it. Made from the picture's own pixels each time, so changing
/// the scale never loses quality. A shrink is made first, with Lanczos, so the turn does not skip pixels, and an enlargement together with
/// the turn, so the picture is resampled once.
pub fn placed_picture(
  p_picture: &Image, p_middle: (f32, f32), p_scale: f32, p_rotation: Option<f32>, p_hardware: Hardware,
) -> (Image, (f32, f32)) {
  let mut picture = p_picture.clone();
  let (before_width, before_height) = picture.dimensions::<u32>();
  let (target_width, target_height) =
    ((before_width as f32 * p_scale).round().max(1.0) as u32, (before_height as f32 * p_scale).round().max(1.0) as u32);
  if p_scale > 0.0 && p_scale < 0.5 && before_width > 0 && before_height > 0 {
    // The resize reads a fixed handful of pixels, so a shrink to less than half would skip the ones between: it starts from the picture halved as
    // often as that leaves at least half still to go, each halving the mean of the pixels it replaces.
    let level = (1.0 / p_scale).log2().floor() as u32;
    let (width, height) = level_size(before_width, before_height, level);
    picture = Image::new_from_pixels(width, height, picture.region(level, 0, 0, width, height), Channels::RGBA);
  }
  let _timing = crate::trace::timing(std::time::Duration::from_millis(3), || {
    format!("a picture of {before_width}x{before_height} scaled by {p_scale} and turned by {p_rotation:?} ({p_hardware:?})")
  });
  // Every shrink is made with Lanczos, which looks at enough pixels to keep a shrunk photo smooth. The automatic choice uses bilinear for
  // a shrink of less than half, which skips pixels and shows as a rough, pixelated picture.
  let algorithm = if p_scale < 1.0 { TransformAlgorithm::Lanczos } else { TransformAlgorithm::Bicubic };
  let mut change = transform().with_algorithm(algorithm).with_hardware(p_hardware);
  if p_scale != 1.0 {
    change = change.with_size(ResizeTarget::Exact(Size::new(target_width, target_height)));
  }
  if let Some(degrees) = p_rotation {
    change = change.with_rotation(degrees);
  }
  change.apply(&mut picture);
  let (after_width, after_height) = picture.dimensions::<u32>();
  let (scaled_width, scaled_height) = if p_scale != 1.0 {
    (target_width as f32, target_height as f32)
  } else {
    (before_width as f32, before_height as f32)
  };
  let (mut middle_x, mut middle_y) = (p_middle.0 * scaled_width / before_width as f32, p_middle.1 * scaled_height / before_height as f32);
  if let Some(degrees) = p_rotation {
    // The picture turned about its own middle and grew to hold its tilted corners, so the point, which is not always the picture's middle,
    // is carried round it.
    let (across, down) = (middle_x - scaled_width / 2.0, middle_y - scaled_height / 2.0);
    let (sin, cos) = degrees.to_radians().sin_cos();
    middle_x = after_width as f32 / 2.0 + across * cos - down * sin;
    middle_y = after_height as f32 / 2.0 + across * sin + down * cos;
  }
  (picture, (middle_x, middle_y))
}

/// The GPU pass that blends `p_picture`, placed as `p_placement` says, over the image it runs on, with the blend mode numbered `p_mode`
/// (see [`BlendMode::shader_index`](crate::BlendMode::shader_index)) and the opacity (0 to 1). The picture is given to it by the caller, at binding 3.
pub(crate) fn placed_blend_pass(p_placement: &Placement, p_mode: u32, p_opacity: f32, p_shape: Option<([u8; 3], u8)>) -> GpuPass {
  let (sin, cos) = p_placement.rotation.to_radians().sin_cos();
  let scale = p_placement.scale;
  let ((middle_x, middle_y), (base_x, base_y)) = (p_placement.middle_in_picture, p_placement.middle_in_base);
  // The inverse of the placement: the spot of the picture that lands on a pixel at `p`, with the first pixel's center at 0.
  let (x_from_x, x_from_y) = (cos / scale, sin / scale);
  let (y_from_x, y_from_y) = (-sin / scale, cos / scale);
  let row_x = [x_from_x, x_from_y, middle_x - 0.5 - (x_from_x * base_x + x_from_y * base_y), 0.0];
  let row_y = [y_from_x, y_from_y, middle_y - 0.5 - (y_from_x * base_x + y_from_y * base_y), 0.0];
  let kernel = p_placement.algorithm().interpolation().shader_mode();
  let mut uniforms: Vec<u8> = [p_opacity.to_le_bytes(), p_mode.to_le_bytes(), kernel.to_le_bytes(), [0; 4]].concat();
  for value in row_x.into_iter().chain(row_y) {
    uniforms.extend(value.to_le_bytes());
  }
  // The ink: the color and, one more than the alpha above which the shape is solid, or 0 to read the picture as it is.
  let ink = p_shape.map_or([0u32; 4], |(color, above)| [color[0] as u32, color[1] as u32, color[2] as u32, above as u32 + 1]);
  uniforms.extend(ink.iter().flat_map(|value| value.to_le_bytes()));
  // How many of the picture's pixels lie under one pixel it is drawn on, along each side.
  uniforms[12..16].copy_from_slice(&(1.0 / scale).to_le_bytes());
  GpuPass::new(PLACED_BLEND_SHADER, uniforms).with_window()
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_picture_without_a_turn_or_scale_is_put_where_its_middle_goes() {
    let placement = Placement { middle_in_picture: (5.0, 5.0), middle_in_base: (20.0, 30.0), scale: 1.0, rotation: 0.0 };
    assert_eq!(placement.corners((10, 10)), [(15.0, 25.0), (25.0, 25.0), (25.0, 35.0), (15.0, 35.0)]);
  }

  #[test]
  fn a_quarter_turn_clockwise_carries_the_top_right_corner_to_the_bottom_right() {
    let placement = Placement { middle_in_picture: (5.0, 5.0), middle_in_base: (0.0, 0.0), scale: 1.0, rotation: 90.0 };
    let corners = placement.corners((10, 10));
    // The top right corner (5, -5 from the middle) goes to (5, 5): bottom right.
    assert!((corners[1].0 - 5.0).abs() < 1e-4 && (corners[1].1 - 5.0).abs() < 1e-4, "{corners:?}");
  }
}
