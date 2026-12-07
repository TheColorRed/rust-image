use crate::common::*;

use crate::blur::{GaussianBlur, LensBlur, gaussian_blur};
use abra_core::image::gpu::{GpuAux, GpuPass, GpuProcessor};
use mask::Mask;
use options::Effect;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FocusShape {
  /// Circular focus area.
  Circle,
  /// Square focus area.
  Square,
  /// Diamond-shaped focus area.
  Diamond,
  /// Horizontal band of focus through the center, like a tilt-shift lens.
  Horizontal,
  /// Vertical band of focus through the center.
  Vertical,
}

/// The blur applied outside the focus area. Pass a blur builder to [`FocusBlur::with_blur`], which converts it.
#[derive(Clone)]
pub enum BlurType {
  Gaussian(GaussianBlur),
  Lens(LensBlur),
}

impl From<GaussianBlur> for BlurType {
  fn from(p_blur: GaussianBlur) -> Self {
    BlurType::Gaussian(p_blur)
  }
}

impl From<LensBlur> for BlurType {
  fn from(p_blur: LensBlur) -> Self {
    BlurType::Lens(p_blur)
  }
}

macro_rules! clamp_with_fn {
  ($(#[$doc:meta])* $name:ident, $field:ident, $min:expr, $max:expr) => {
    $(#[$doc])*
    pub fn $name(mut self, value: f32) -> Self {
      self.$field = value.clamp($min, $max);
      self
    }
  };
}

macro_rules! positive_with_fn {
  ($(#[$doc:meta])* $name:ident, $field:ident) => {
    $(#[$doc])*
    pub fn $name(mut self, value: f32) -> Self {
      self.$field = value.max(0.0);
      self
    }
  };
}

/// How many numbers describe one focus area.
const FOCUS_VALUES: usize = 8;

/// Where a focus area sits and how its edge fades into the blur.
///
/// Distances are normalized so that `1.0` is half of the image's shorter side; a circle with a radius of `1.0`
/// centered in the image touches the nearest edges.
#[derive(Clone, Copy, Debug)]
pub struct FocusGeometry {
  center_x: f32,
  center_y: f32,
  radius: f32,
  sharpness: f32,
  midpoint: f32,
  aspect_ratio: f32,
  rotation: f32,
  strength: f32,
}

impl Default for FocusGeometry {
  fn default() -> Self {
    Self {
      center_x: 0.5,
      center_y: 0.5,
      radius: 0.75,
      sharpness: 0.25,
      midpoint: 0.5,
      aspect_ratio: 0.0,
      rotation: 0.0,
      strength: 1.0,
    }
  }
}

impl FocusGeometry {
  pub fn new() -> Self {
    Self::default()
  }

  clamp_with_fn!(
    /// Horizontal center of the focus area as a fraction of the image width. Defaults to `0.5`.
    with_center_x, center_x, 0.0, 1.0
  );
  clamp_with_fn!(
    /// Vertical center of the focus area as a fraction of the image height. Defaults to `0.5`.
    with_center_y, center_y, 0.0, 1.0
  );
  positive_with_fn!(
    /// Distance from the center to where the blur reaches full strength. Defaults to `0.75`.
    with_radius, radius
  );
  clamp_with_fn!(
    /// Fraction of the radius that stays fully sharp. `1.0` is a hard edge. Defaults to `0.25`.
    with_sharpness, sharpness, 0.0, 1.0
  );
  clamp_with_fn!(
    /// Where in the fade the blur reaches half strength. Lower values blur sooner. Defaults to `0.5` (linear).
    with_midpoint, midpoint, 0.0, 1.0
  );
  clamp_with_fn!(
    /// Flattens the shape vertically: `0.0` is round, values toward `1.0` are flatter. Ignored by
    /// [`FocusShape::Horizontal`] and [`FocusShape::Vertical`]. Defaults to `0.0`.
    with_aspect_ratio, aspect_ratio, 0.0, 1.0
  );
  clamp_with_fn!(
    /// Clockwise rotation of the shape in degrees. Defaults to `0.0`.
    with_rotation, rotation, -180.0, 180.0
  );
  clamp_with_fn!(
    /// How strong the blur around this area is, as a share of the full blur. Between areas of different strengths it
    /// changes gradually, each area counting for more the nearer it is. Defaults to `1.0`.
    with_strength, strength, 0.0, 1.0
  );

  /// The numbers of the geometry in the order `focus.wgsl` reads them.
  fn values(&self) -> [f32; FOCUS_VALUES] {
    [self.center_x, self.center_y, self.radius, self.sharpness, self.midpoint, self.aspect_ratio, self.rotation.to_radians(), self.strength]
  }

  /// Blur strength at a pixel: `0.0` is fully sharp and `1.0` is fully blurred.
  /// - `p_x`, `p_y`: The pixel position.
  /// - `p_width`, `p_height`: The image dimensions.
  /// - `p_shape`: The shape of the focus area.
  fn weight(&self, p_x: f32, p_y: f32, p_width: f32, p_height: f32, p_shape: FocusShape) -> f32 {
    let unit = (p_width.min(p_height) / 2.0).max(1.0);
    let dx = (p_x - self.center_x * p_width) / unit;
    let dy = (p_y - self.center_y * p_height) / unit;
    // Rotate the point into the shape's own frame so the shape itself appears rotated clockwise.
    let (sin, cos) = self.rotation.to_radians().sin_cos();
    let local_x = dx * cos + dy * sin;
    let local_y = -dx * sin + dy * cos;
    // Keep a sliver of height so a fully flattened shape still has an inside.
    let flatten = 1.0 - self.aspect_ratio * 0.95;
    let (ax, ay) = (local_x.abs(), (local_y / flatten).abs());

    let distance = match p_shape {
      FocusShape::Circle => (ax * ax + ay * ay).sqrt(),
      FocusShape::Square => ax.max(ay),
      FocusShape::Diamond => ax + ay,
      FocusShape::Horizontal => local_y.abs(),
      FocusShape::Vertical => local_x.abs(),
    };

    let inner = self.radius * self.sharpness;
    if distance <= inner {
      return 0.0;
    }
    if distance >= self.radius {
      return 1.0;
    }
    let t = (distance - inner) / (self.radius - inner);
    // Bend the fade so it reaches 0.5 at the midpoint; a midpoint of 0.5 gives a straight line.
    let midpoint = self.midpoint.clamp(0.01, 0.99);
    t.powf(0.5f32.ln() / midpoint.ln())
  }
}

/// Blur outside one or more focus areas while keeping the areas themselves sharp. Create one with [`focus_blur`], adjust it with the
/// `with_*` methods, then run it with [`Apply::apply`].
///
/// A mask or area set with [`Apply::with_options`] is combined with the focus area, so the blur only lands where
/// both allow it.
#[derive(Clone)]
pub struct FocusBlur {
  /// Where each focus area sits.
  geometries: Vec<FocusGeometry>,
  /// Shape of the focus areas.
  shape: FocusShape,
  /// Blur to apply outside the focus area.
  blur: BlurType,
  /// How much color is taken away outside the focus areas.
  desaturation: f32,
  options: Options,
}

impl GpuProcessor for FocusBlur {
  /// A Gaussian blur is a horizontal and a vertical pass whose radius is worked out for each pixel from the areas. Any
  /// other blur runs as it is and is then mixed into the original by the same amounts.
  fn passes(&self, p_width: u32, p_height: u32) -> Vec<GpuPass> {
    // Each area is a row of the table, and each of its numbers one texel holding the bytes of an `f32`. The shader works
    // the amounts out from them for every pixel it draws, so they are right for any part of the photo at any zoom, and no
    // mask the size of the photo has to be made or sent to the GPU.
    let rows = self.geometries.len() as u32;
    let mut table: Vec<u8> = self.geometries.iter().flat_map(|geometry| geometry.values()).flat_map(f32::to_le_bytes).collect();
    // A texture cannot be empty, so no areas is one row of zeros that the count leaves unread.
    table.resize(table.len().max(FOCUS_VALUES * 4), 0);
    let table: std::sync::Arc<[u8]> = table.into();
    let pass = |mode: u32, radius: u32| {
      let words = [self.shape as u32, rows, mode, radius, self.desaturation.to_bits(), 0, 0, 0];
      let uniforms: Vec<u8> = words.iter().flat_map(|value| value.to_le_bytes()).collect();
      let aux = GpuAux { width: FOCUS_VALUES as u32, height: rows.max(1), rgba: table.clone() };
      GpuPass::new(include_str!("./focus.wgsl"), uniforms).with_window().with_base().with_aux(aux)
    };
    match &self.blur {
      BlurType::Gaussian(blur) if blur.radius == 0 && self.desaturation == 0.0 => Vec::new(),
      BlurType::Gaussian(blur) => [1, 2].map(|mode| pass(mode, blur.radius).with_reach(blur.radius as f32)).into(),
      BlurType::Lens(blur) => {
        let mut passes = blur.gpu_processor().map(|gpu| gpu.passes(p_width, p_height)).unwrap_or_default();
        if !passes.is_empty() {
          passes.push(pass(0, 0));
        }
        passes
      }
    }
  }
}

impl FocusBlur {
  /// Sets where the focus areas sit and how their edges fade. A pixel is as sharp as the area that keeps it sharpest
  /// says, and with no areas the whole image is blurred. Defaults to one [`FocusGeometry::default`].
  pub fn with_geometries(mut self, p_geometries: impl IntoIterator<Item = FocusGeometry>) -> Self {
    self.geometries = p_geometries.into_iter().collect();
    self
  }

  /// Takes color away outside the focus areas: `0.0` (the default) keeps it and `1.0` makes what is outside gray. It
  /// fades in as the blur does, but does not depend on how strong the blur is.
  pub fn with_desaturation(mut self, p_amount: f32) -> Self {
    self.desaturation = p_amount.clamp(0.0, 1.0);
    self
  }

  /// Sets the shape of the focus areas. Defaults to [`FocusShape::Circle`].
  pub fn with_shape(mut self, p_shape: FocusShape) -> Self {
    self.shape = p_shape;
    self
  }

  /// Sets the blur applied outside the focus area, such as `gaussian_blur(12)` or `lens_blur(8)`. Any options set on
  /// that blur are replaced by the focus mask. Defaults to `gaussian_blur(25)`.
  pub fn with_blur(mut self, p_blur: impl Into<BlurType>) -> Self {
    self.blur = p_blur.into();
    self
  }

  /// How far outside the areas a pixel is (`0.0` inside any of them, `1.0` beyond every fade).
  /// The second number is how much of the blur lands on it: none inside any area, and away from them the strengths of the areas, each
  /// counting for more the nearer it is.
  fn amount(&self, p_x: f32, p_y: f32, p_width: f32, p_height: f32) -> (f32, f32) {
    let unit = (p_width.min(p_height) / 2.0).max(1.0);
    let (mut fade, mut strengths, mut shares) = (1.0f32, 0.0f32, 0.0f32);
    for geometry in &self.geometries {
      fade = fade.min(geometry.weight(p_x, p_y, p_width, p_height, self.shape));
      let dx = (p_x - geometry.center_x * p_width) / unit;
      let dy = (p_y - geometry.center_y * p_height) / unit;
      let share = 1.0 / (dx * dx + dy * dy + 0.0001);
      strengths += share * geometry.strength;
      shares += share;
    }
    (fade, if shares > 0.0 { fade * strengths / shares } else { fade })
  }

  /// The amount of every pixel, row by row.
  fn amounts(&self, p_width: u32, p_height: u32) -> (Vec<f32>, Vec<f32>) {
    let (width, height) = (p_width as f32, p_height as f32);
    (0..(p_width * p_height) as usize)
      .into_par_iter()
      .map(|i| self.amount((i as u32 % p_width) as f32 + 0.5, (i as u32 / p_width) as f32 + 0.5, width, height))
      .unzip()
  }
}

/// One direction of a Gaussian blur whose radius is `p_radius` times each pixel's amount, in the same steps as
/// `focus.wgsl`.
fn blur_by_amount(p_pixels: &[u8], p_amounts: &[f32], p_width: usize, p_height: usize, p_radius: f32, p_down: bool) -> Vec<u8> {
  let mut out = p_pixels.to_vec();
  out.par_chunks_mut(4).enumerate().for_each(|(i, pixel)| {
    let radius = p_amounts[i] * p_radius;
    if radius < 0.01 {
      return;
    }
    let (x, y) = (i % p_width, i / p_width);
    let (position, length, step) = if p_down { (y, p_height, p_width) } else { (x, p_width, 1) };
    let sigma = (radius / 2.0).max(0.001);
    let reach = radius.ceil() as isize;
    let (mut sums, mut total) = ([0.0f32; 4], 0.0f32);
    for offset in -reach..=reach {
      // The outermost pixel counts by how far the radius reaches into it, so a radius that grows does so smoothly.
      let cover = (radius - offset.unsigned_abs() as f32 + 1.0).clamp(0.0, 1.0);
      let weight = cover * (-((offset * offset) as f32) / (2.0 * sigma * sigma)).exp();
      let neighbour = (position as isize + offset).clamp(0, length as isize - 1) as usize;
      let from = (i + neighbour * step - position * step) * 4;
      for channel in 0..4 {
        sums[channel] += p_pixels[from + channel] as f32 * weight;
      }
      total += weight;
    }
    for channel in 0..4 {
      pixel[channel] = (sums[channel] / total).round() as u8;
    }
  });
  out
}

impl Effect for FocusBlur {
  fn options(&self) -> &Options {
    &self.options
  }

  fn options_mut(&mut self) -> &mut Options {
    &mut self.options
  }

  fn positional(&self) -> bool {
    // The focus areas are relative to the entire image, not an area crop.
    true
  }

  fn cpu_processor(&self, p_image: &mut Image) {
    let (width, height) = p_image.dimensions::<u32>();
    let (fades, amounts) = self.amounts(width, height);
    match &self.blur {
      BlurType::Gaussian(blur) => {
        let (w, h, radius) = (width as usize, height as usize, blur.radius as f32);
        let across = blur_by_amount(p_image.rgba(), &amounts, w, h, radius, false);
        p_image.set_rgba(blur_by_amount(&across, &amounts, w, h, radius, true));
      }
      BlurType::Lens(blur) => {
        let values = amounts.iter().map(|amount| (amount * 255.0).round() as u8).collect();
        let options = ApplyOptions::new().with_mask(Mask::from_values(width, height, values));
        blur.clone().with_options(options).apply(&mut *p_image);
      }
    }
    if self.desaturation > 0.0 {
      let mut pixels = p_image.to_rgba_vec();
      pixels.par_chunks_mut(4).zip(fades.par_iter()).for_each(|(pixel, fade)| {
        let gray = 0.299 * pixel[0] as f32 + 0.587 * pixel[1] as f32 + 0.114 * pixel[2] as f32;
        for channel in &mut pixel[..3] {
          *channel = (*channel as f32 + (gray - *channel as f32) * fade * self.desaturation).round() as u8;
        }
      });
      p_image.set_rgba(pixels);
    }
  }

  fn gpu_processor(&self) -> Option<&dyn GpuProcessor> {
    match &self.blur {
      BlurType::Gaussian(_) => Some(self),
      BlurType::Lens(blur) if blur.gpu_processor().is_some() => Some(self),
      BlurType::Lens(_) => None,
    }
  }
}

/// Blurs the image outside a focus area. By default the focus is a circle in the center and the blur is
/// `gaussian_blur(25)`.
pub fn focus_blur() -> FocusBlur {
  FocusBlur {
    geometries: vec![FocusGeometry::default()],
    shape: FocusShape::Circle,
    blur: gaussian_blur(25).into(),
    desaturation: 0.0,
    options: None,
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use abra_core::Color;

  /// A striped image, so any blur changes the pixels.
  fn striped_image(p_width: u32, p_height: u32) -> Image {
    let mut image = Image::new(p_width, p_height);
    for y in 0..p_height {
      for x in 0..p_width {
        let value = if x % 2 == 0 { 0 } else { 255 };
        image.set_pixel(x, y, (value, value, value, 255));
      }
    }
    image
  }

  fn pixel(p_image: &Image, p_x: u32, p_y: u32) -> (u8, u8, u8, u8) {
    p_image.get_pixel(p_x, p_y).unwrap()
  }

  #[test]
  fn circle_weight_is_sharp_inside_and_blurred_outside() {
    let geometry = FocusGeometry::new().with_radius(0.5).with_sharpness(1.0);
    assert_eq!(geometry.weight(50.0, 50.0, 100.0, 100.0, FocusShape::Circle), 0.0);
    assert_eq!(geometry.weight(0.0, 0.0, 100.0, 100.0, FocusShape::Circle), 1.0);
  }

  #[test]
  fn midpoint_sets_half_strength() {
    // Radius 1.0 with no sharp core: at 100x100 the fade runs from the center to 50px out.
    for midpoint in [0.2, 0.5, 0.8] {
      let geometry = FocusGeometry::new().with_radius(1.0).with_sharpness(0.0).with_midpoint(midpoint);
      let weight = geometry.weight(50.0 + 50.0 * midpoint, 50.0, 100.0, 100.0, FocusShape::Circle);
      assert!((weight - 0.5).abs() < 1e-3, "midpoint {midpoint} -> {weight}");
    }
  }

  #[test]
  fn horizontal_band_ignores_x() {
    let geometry = FocusGeometry::new().with_radius(0.2).with_sharpness(1.0);
    assert_eq!(geometry.weight(0.0, 50.0, 100.0, 100.0, FocusShape::Horizontal), 0.0);
    assert_eq!(geometry.weight(99.0, 50.0, 100.0, 100.0, FocusShape::Horizontal), 0.0);
    assert_eq!(geometry.weight(50.0, 0.0, 100.0, 100.0, FocusShape::Horizontal), 1.0);
  }

  #[test]
  fn rotation_turns_the_band() {
    let geometry = FocusGeometry::new().with_radius(0.2).with_sharpness(1.0).with_rotation(90.0);
    assert_eq!(geometry.weight(50.0, 0.0, 100.0, 100.0, FocusShape::Horizontal), 0.0);
    assert_eq!(geometry.weight(0.0, 50.0, 100.0, 100.0, FocusShape::Horizontal), 1.0);
  }

  #[test]
  fn keeps_center_sharp_and_blurs_corners() {
    let original = striped_image(64, 64);
    let mut image = original.clone();
    focus_blur()
      .with_geometries([FocusGeometry::new().with_radius(0.5).with_sharpness(1.0)])
      .with_blur(gaussian_blur(3))
      .apply(&mut image);

    assert_eq!(pixel(&image, 32, 32), pixel(&original, 32, 32));
    assert_ne!(pixel(&image, 1, 1), pixel(&original, 1, 1));
  }

  #[test]
  fn black_user_mask_leaves_image_unchanged() {
    let original = striped_image(32, 32);
    let mut image = original.clone();
    let mask = Mask::from_image(Image::new_from_color(32, 32, Color::from_rgba(0, 0, 0, 255)));
    focus_blur().with_blur(gaussian_blur(3)).with_options(ApplyOptions::new().with_mask(mask)).apply(&mut image);

    assert_eq!(image.rgba(), original.rgba());
  }

  /// Two small areas, in the top left and bottom right.
  fn two_areas() -> [FocusGeometry; 2] {
    let area = FocusGeometry::new().with_radius(0.35).with_sharpness(0.6).with_midpoint(0.3).with_aspect_ratio(0.4).with_rotation(30.0);
    [area.with_center_x(0.2).with_center_y(0.2), area.with_center_x(0.8).with_center_y(0.8)]
  }

  #[test]
  fn every_area_stays_sharp() {
    let original = striped_image(100, 100);
    let mut image = original.clone();
    focus_blur().with_geometries(two_areas()).with_blur(gaussian_blur(3)).apply(&mut image);

    assert_eq!(pixel(&image, 20, 20), pixel(&original, 20, 20));
    assert_eq!(pixel(&image, 80, 80), pixel(&original, 80, 80));
    assert_ne!(pixel(&image, 50, 50), pixel(&original, 50, 50));
  }

  #[test]
  fn gpu_pixels_match_the_cpu_pixels() -> anyhow::Result<()> {
    use gpu::{GpuContext, LiveRenderer};
    let mut renderer = LiveRenderer::new(GpuContext::new_default_blocking()?);
    let (width, height) = (90u32, 60u32);
    let original = striped_image(width, height);

    for shape in [FocusShape::Circle, FocusShape::Square, FocusShape::Diamond, FocusShape::Horizontal, FocusShape::Vertical] {
      let [first, second] = two_areas();
      for areas in [vec![first.with_strength(0.4), second], Vec::new()] {
        let effect = focus_blur().with_geometries(areas).with_shape(shape).with_blur(gaussian_blur(4)).with_desaturation(0.7);
        let mut expected = original.clone();
        effect.apply_on_cpu(&mut expected);
        let actual = renderer.process(&[effect.passes(width, height)], width, height, original.rgba())?;
        for (index, (a, e)) in actual.iter().zip(expected.rgba()).enumerate() {
          assert!(a.abs_diff(*e) <= 2, "{shape:?}, byte {index}: gpu {a} vs cpu {e}");
        }
      }
    }
    Ok(())
  }

  #[test]
  fn each_area_has_its_own_strength() {
    let [weak, strong] = two_areas().map(|area| area.with_radius(0.2));
    let effect = focus_blur().with_geometries([weak.with_strength(0.2), strong]);
    // The corners beyond each area, and the middle between them.
    assert!(effect.amount(0.0, 0.0, 100.0, 100.0).1 < 0.3);
    assert!(effect.amount(99.0, 99.0, 100.0, 100.0).1 > 0.9);
    let between = effect.amount(50.0, 50.0, 100.0, 100.0).1;
    assert!((between - 0.6).abs() < 0.01, "half way between is half way: {between}");
  }

  #[test]
  fn no_strength_leaves_the_image_unchanged() {
    let original = striped_image(40, 40);
    let mut image = original.clone();
    focus_blur().with_geometries([FocusGeometry::new().with_strength(0.0)]).with_blur(gaussian_blur(6)).apply(&mut image);
    assert_eq!(image.rgba(), original.rgba());
  }

  #[test]
  fn desaturation_grays_only_what_is_outside() {
    let original = Image::new_from_color(60, 60, Color::from_rgba(200, 40, 40, 255));
    let mut image = original.clone();
    let area = FocusGeometry::new().with_radius(0.4).with_sharpness(1.0);
    focus_blur().with_geometries([area]).with_blur(gaussian_blur(0)).with_desaturation(1.0).apply(&mut image);

    assert_eq!(pixel(&image, 30, 30), pixel(&original, 30, 30));
    let (r, g, b, _) = pixel(&image, 1, 1);
    assert!(r == g && g == b, "{r} {g} {b}");
  }
}
