//! Images whose pixels are made on the GPU, and only when somebody looks at them.
//!
//! [`blended`] and [`generated`] return an [`Image`] that has not been computed. It remembers how it is made, and a chain
//! of blends over one image stays one chain: it runs on the GPU in one go the first time the pixels are read, with nothing
//! copied back to the CPU in between. A preview that can draw the chain itself never reads the pixels at all. The image
//! blended on top is handed to the shader as pixels, so one that is itself deferred, such as a gradient, is made first.
//!
//! The CPU version of every step is kept. It is what runs when there is no GPU, when the GPU is off, when a step has no
//! shader, or when the GPU fails, so asking for the pixels always works. The recipes are only made when the GPU is ready;
//! otherwise these functions just do the work and return a plain image.

use std::any::Any;
use std::sync::{Arc, OnceLock};

use primitives::DeferredPixels;

use crate::image::gpu::{CpuProcessor, GpuAux, GpuPass, GpuTexture, Hardware, ready_gpu_provider, ready_resident_provider};
use crate::image::image_ext::ImageExt;
use crate::image::levels::{copy_clamped, level_size};
use crate::combine::layers::silhouette_on_cpu;
use crate::trace::{timing, trace};
use std::time::Duration;
use crate::transform::{Placement, placed_blend_pass, placed_picture};
use crate::{BlendMode, Channels, Image, blend::blend};

/// A job at least this long is worth a line in the timing output.
const SLOW: Duration = Duration::from_millis(3);

/// Something that makes a whole image from nothing, such as a gradient.
pub trait Generator: Send + Sync + std::fmt::Debug {
  /// The image on the CPU. This is the reference the shader must match.
  fn render(&self, p_width: u32, p_height: u32) -> Image;

  /// Whether [`passes`](Self::passes) has a shader.
  fn has_gpu(&self) -> bool {
    true
  }

  /// The one color the image is, when it is nothing but that: a blend can then write the color where it lays the image, with no texture and no run
  /// of its own to make the image first. `None` (the default) for any other image.
  fn flat_color(&self) -> Option<primitives::Color> {
    None
  }

  /// The passes that write the image, for an image of the given size. They only use the input for its size. `None` when
  /// there is no shader.
  fn passes(&self, p_width: u32, p_height: u32) -> Option<Vec<GpuPass>>;
}

/// An effect kept in a recipe, so the CPU can still run it when the GPU cannot.
struct Step(Arc<dyn CpuProcessor>);

impl std::fmt::Debug for Step {
  fn fmt(&self, p_formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    p_formatter.write_str("Step")
  }
}

#[derive(Debug)]
enum Node {
  /// An image made by a generator.
  Generated(Arc<dyn Generator>),
  /// `base` with an effect applied to all of it.
  Effect { base: Image, effect: Step },
  /// `top` put over `base` with a blend mode, with its top left corner at `offset` in `base`.
  Blend {
    base: Image,
    top: Image,
    offset: (i32, i32),
    mode: BlendMode,
    opacity: f32,
    /// When set, the top is read as the flat shape of it in this color (and the alpha above which it is solid), as `silhouette` makes it.
    shape: Option<([u8; 3], u8)>,
  },
  /// `top` put over `base` scaled and turned as `placement` says, with a blend mode, in one step: the GPU samples the top through the scale and
  /// the turn, so changing them makes a new recipe over the same pixels and nothing is made or read back.
  BlendPlaced {
    base: Image,
    top: Image,
    placement: Placement,
    mode: BlendMode,
    opacity: f32,
    /// As in `Blend`: the top is read as the flat shape of it in this color.
    shape: Option<([u8; 3], u8)>,
  },
}

/// How a deferred image is made. Whoever reads the pixels, or draws them, gets them from here.
#[derive(Debug)]
pub struct Recipe {
  width: u32,
  height: u32,
  node: Node,
}

/// A GPU run that is ready to go: the pixels it starts from, and the passes to run over them.
struct Plan {
  root: Image,
  passes: Vec<Vec<GpuPass>>,
}

fn recipe_of(p_image: &Image) -> Option<&Recipe> {
  p_image.deferred()?.as_any().downcast_ref::<Recipe>()
}

/// Whether recipes are worth making: the GPU is allowed and has started.
pub fn gpu_ready() -> bool {
  ready_gpu_provider(Hardware::Auto).is_some()
}

/// One color all over, made where it is needed: a shader writes it on the GPU, and the CPU fills it when there is no GPU.
#[derive(Debug)]
struct FlatColor(primitives::Color);

impl Generator for FlatColor {
  fn render(&self, p_width: u32, p_height: u32) -> Image {
    Image::new_from_color(p_width, p_height, self.0)
  }

  fn flat_color(&self) -> Option<primitives::Color> {
    Some(self.0)
  }

  fn passes(&self, _p_width: u32, _p_height: u32) -> Option<Vec<GpuPass>> {
    let uniforms: Vec<u8> = [self.0.r, self.0.g, self.0.b, self.0.a].into_iter().flat_map(|channel| (channel as u32).to_le_bytes()).collect();
    Some(vec![GpuPass::new(include_str!("./flat_color.wgsl"), uniforms)])
  }
}

/// An image of `p_width` x `p_height` pixels of one color. With a GPU it is not made until its pixels are read, and when it is blended into
/// another picture it is made there: no buffer of pixels is made on the CPU or uploaded for it, which a large flat card would otherwise cost.
/// Without a GPU it is the image [`Image::new_from_color`] makes.
pub fn flat_color(p_width: u32, p_height: u32, p_color: primitives::Color) -> Image {
  generated(p_width, p_height, Arc::new(FlatColor(p_color)))
}

/// An image `p_generator` makes. Deferred when the GPU can put it over other images; otherwise made now.
pub fn generated(p_width: u32, p_height: u32, p_generator: Arc<dyn Generator>) -> Image {
  if !p_generator.has_gpu() || !gpu_ready() {
    return p_generator.render(p_width, p_height);
  }
  Image::from_deferred(
    p_width,
    p_height,
    Arc::new(Recipe {
      width: p_width,
      height: p_height,
      node: Node::Generated(p_generator),
    }),
  )
}

/// `p_top` put over `p_base` with `p_mode`, as a new image, with `p_opacity` from 0 to 1 on top of the top's own alpha.
/// Neither image is changed. Deferred when the GPU can do it (a built-in mode); otherwise made now, with the same pixels
/// either way. The top's top left corner is the base's, and it can be any size.
pub fn blended(p_base: &Image, p_top: &Image, p_mode: BlendMode, p_opacity: f32) -> Image {
  laid(p_base, p_top, (0, 0), p_mode, p_opacity)
}

/// Whether `p_top`, with its top left corner at `p_offset` in `p_base`, covers any of it.
fn overlaps(p_base: &Image, p_top: &Image, p_offset: (i32, i32)) -> bool {
  let (base_width, base_height) = p_base.dimensions::<i64>();
  let (top_width, top_height) = p_top.dimensions::<i64>();
  let (left, top) = (p_offset.0 as i64, p_offset.1 as i64);
  left < base_width && top < base_height && left + top_width > 0 && top + top_height > 0
}

/// `p_top` put over `p_base` with its top left corner at `p_offset` in the base (negative or past an edge is fine: only the part that
/// covers the base is used), as a new image, with `p_mode` and `p_opacity` from 0 to 1 on top of the top's own alpha. Neither image is changed.
/// Deferred when the GPU can do it (a built-in mode), so a stack of layers is one chain that runs on the GPU in one go when it is read or drawn;
/// otherwise made now, with the same pixels either way.
pub fn laid(p_base: &Image, p_top: &Image, p_offset: (i32, i32), p_mode: BlendMode, p_opacity: f32) -> Image {
  let opacity = p_opacity.clamp(0.0, 1.0);
  if opacity == 0.0 || !overlaps(p_base, p_top, p_offset) {
    return p_base.clone();
  }
  let (width, height) = p_base.dimensions::<u32>();
  if p_mode.shader_index().is_none() || !gpu_ready() {
    let mut result = p_base.clone();
    blend(p_top).with_offset(p_offset).with_mode(p_mode).with_opacity(opacity).apply(&mut result);
    return result;
  }
  // A top made by a generator without a shader would have to be made on the CPU first; that is still correct, so it stays
  // deferred and the plan simply uses the top's pixels.
  Image::from_deferred(
    width,
    height,
    Arc::new(Recipe {
      width,
      height,
      node: Node::Blend {
        base: p_base.clone(),
        top: p_top.clone(),
        offset: p_offset,
        mode: p_mode,
        opacity,
        shape: None,
      },
    }),
  )
}

/// Puts `p_top` over `p_base` in place, as [`laid`] does: with its top left corner at `p_offset`, the mode and the opacity. With a GPU the base
/// becomes a deferred image that has the blend as one more step; without one the blend is made on the base's pixels, with no copy.
pub fn lay_over(p_base: &mut Image, p_top: &Image, p_offset: (i32, i32), p_mode: BlendMode, p_opacity: f32) {
  let opacity = p_opacity.clamp(0.0, 1.0);
  if opacity == 0.0 || !overlaps(p_base, p_top, p_offset) {
    return;
  }
  if p_mode.shader_index().is_some() && gpu_ready() {
    *p_base = laid(p_base, p_top, p_offset, p_mode, opacity);
  } else {
    blend(p_top).with_offset(p_offset).with_mode(p_mode).with_opacity(opacity).apply(p_base);
  }
}

/// `p_base` with `p_effect` applied to all of it, as a new image that is not computed until somebody looks at it. The effect's
/// CPU version is kept, so asking for the pixels always works, and so does asking for just a part of them
/// ([`region`](crate::image::image_ext::ImageExt::region)): an effect with a shader is drawn by whoever can draw it, and one
/// without is run on the part that is asked for, with the pixels around it that it reads.
pub fn effect_applied(p_base: &Image, p_effect: Arc<dyn CpuProcessor>) -> Image {
  let (width, height) = p_base.dimensions::<u32>();
  Image::from_deferred(
    width,
    height,
    Arc::new(Recipe {
      width,
      height,
      node: Node::Effect {
        base: p_base.clone(),
        effect: Step(p_effect),
      },
    }),
  )
}

/// An image's pixels as the GPU is given them, kept for as long as the pixels are the same, so a layer that does not change is uploaded once and not
/// again every time the picture it is in is drawn.
struct Upload(Arc<[u8]>);

/// The pixels of `p_image` as a texture for a pass. If it is itself deferred, reading its pixels makes it first.
fn upload(p_image: &Image) -> GpuAux {
  let (width, height) = p_image.dimensions::<u32>();
  let pixels = p_image.derived(|image| {
    let _timing = timing(SLOW, || format!("pixels made on the CPU side to upload, {width}x{height}"));
    Upload(Arc::from(image.rgba()))
  });
  GpuAux {
    width,
    height,
    rgba: Arc::clone(&pixels.0),
  }
}

/// The pictures a chain blends in that are themselves waiting to be made (not ones that have their pixels), from the last blend down to where
/// the chain starts.
fn chain_tops(p_recipe: &Recipe) -> Vec<Image> {
  let mut tops = Vec::new();
  let mut step = |recipe: &Recipe| -> Option<Image> {
    match &recipe.node {
      Node::Blend { base, top, .. } | Node::BlendPlaced { base, top, .. } => {
        if recipe_of(top).is_some() {
          tops.push(top.clone());
        }
        Some(base.clone())
      }
      Node::Effect { base, .. } => Some(base.clone()),
      Node::Generated(_) => None,
    }
  };
  let mut next = step(p_recipe);
  while let Some(image) = next {
    next = recipe_of(&image).and_then(&mut step);
  }
  tops
}

/// A picture a chain made on the GPU and kept there (`None` when it could not), by the pixels it is for, so the chains that blend it in
/// read it where it is and it is made once.
struct Resident(Option<GpuTexture>);

/// The color `p_top` is, when it is a flat color that is still waiting (see [`flat_color`]).
fn flat_color_of(p_top: &Image) -> Option<primitives::Color> {
  match &recipe_of(p_top)?.node {
    Node::Generated(generator) => generator.flat_color(),
    _ => None,
  }
}

/// `p_pass` reading `p_top` at binding 3. A top that is still waiting is run on the GPU and read from there, so the picture is never copied
/// back to the CPU and uploaded again: whole chains of pictures made from pictures stay on the GPU, and only the one that is asked for as pixels
/// is read back. A top that has its pixels, or a GPU that cannot keep a result, gives the same picture the slow way, by uploading its pixels.
fn with_top(p_pass: GpuPass, p_top: &Image) -> GpuPass {
  match resident(p_top) {
    Some(texture) => p_pass.with_aux_texture(texture),
    None => p_pass.with_aux(upload(p_top)),
  }
}

/// The picture of `p_top` on the GPU, made by running its recipe once for these pixels. `None` when it has no recipe waiting (it has its pixels),
/// when no GPU keeps results, or when the run fails.
fn resident(p_top: &Image) -> Option<GpuTexture> {
  let provider = ready_resident_provider()?;
  let (width, height) = p_top.dimensions::<u32>();
  if recipe_of(p_top).is_none() {
    // A picture that has its pixels is put on the GPU once, for every chain that blends it (the same photo in many cells is one upload).
    if width == 0 || height == 0 {
      return None;
    }
    return p_top
      .derived(|image| {
        let _timing = timing(SLOW, || format!("pixels uploaded to the GPU once, {width}x{height}"));
        Resident((provider.upload)(width, height, image.rgba()).ok())
      })
      .0
      .clone();
  }
  p_top
    .derived(|image| {
      Resident(recipe_of(image).and_then(|recipe| {
        let plan = plan_of(recipe)?;
        let _timing = timing(SLOW, || format!("a GPU run kept on the GPU, {}x{}, {} steps", recipe.width, recipe.height, plan.passes.len()));
        // A chain that starts from a blank image does not upload one.
        let (start_width, start_height) = plan.root.dimensions::<u32>();
        let made = (provider.run)(&plan.passes, start_width, start_height, if plan.root.is_blank() { None } else { Some(plan.root.rgba()) });
        if let Err(error) = &made {
          trace(|| format!("[abra] a GPU run could not keep its picture on the GPU: {error}"));
        }
        // What this picture was made from is not needed to show it, and a collage of 50 cells keeps those in-between pictures at full size, which is
        // more than a GB on the GPU. It is dropped here, and made again by the one chain that blends it if the cell is ever made again (a shadow
        // put on, say), which costs a run.
        if made.is_ok() {
          for top in chain_tops(recipe) {
            top.forget_derived::<Resident>();
          }
        }
        made.ok()
      }))
    })
    .0
    .clone()
}

/// Whether `p_top`, laid as `p_placement` says, covers any of `p_base`.
fn placed_overlaps(p_base: &Image, p_top: &Image, p_placement: &Placement) -> bool {
  let (base_width, base_height) = p_base.dimensions::<u32>();
  let corners = p_placement.corners(p_top.dimensions::<u32>());
  let (left, right) = corners.iter().fold((f32::MAX, f32::MIN), |(low, high), corner| (low.min(corner.0), high.max(corner.0)));
  let (top, bottom) = corners.iter().fold((f32::MAX, f32::MIN), |(low, high), corner| (low.min(corner.1), high.max(corner.1)));
  left < base_width as f32 && top < base_height as f32 && right > 0.0 && bottom > 0.0
}

/// Puts `p_top`, scaled and turned about a point as `p_placement` says, over `p_base` in place, with `p_mode` and the opacity from 0 to 1.
/// With a GPU the base becomes a deferred image that has the blend as one more step, and the picture is scaled and turned by that step: it
/// is given to the GPU as it is, once, and a new scale or turn is a new step over the same pixels, with nothing resampled on the CPU or read
/// back in between. Without a GPU (or for a mode with no shader) the picture is scaled and turned on the CPU and blended.
pub fn lay_over_placed(p_base: &mut Image, p_top: &Image, p_placement: Placement, p_mode: BlendMode, p_opacity: f32) {
  place_over(p_base, p_top, p_placement, p_mode, p_opacity, None);
}

/// [`lay_over_placed`] for the flat shape of `p_top` in `p_color` (an alpha above `p_solid_above` is solid), as [`lay_over_shape`] lays it: a
/// shadow's shape can be scaled down as it is read, so the shadow is made and blurred at a smaller size.
pub fn lay_over_placed_shape(
  p_base: &mut Image, p_top: &Image, p_placement: Placement, p_color: [u8; 3], p_solid_above: u8, p_mode: BlendMode, p_opacity: f32,
) {
  place_over(p_base, p_top, p_placement, p_mode, p_opacity, Some((p_color, p_solid_above)));
}

fn place_over(
  p_base: &mut Image, p_top: &Image, p_placement: Placement, p_mode: BlendMode, p_opacity: f32, p_shape: Option<([u8; 3], u8)>,
) {
  let opacity = p_opacity.clamp(0.0, 1.0);
  if p_placement.scale == 1.0 && p_placement.rotation == 0.0 {
    // A picture that is only moved lands on whole pixels and is an ordinary blend, which reads one pixel for each it draws and not the window of them
    // a scale or a turn needs, and which draws a flat color without making a picture of it.
    let (picture, base) = (p_placement.middle_in_picture, p_placement.middle_in_base);
    let offset = ((base.0 - picture.0).round() as i32, (base.1 - picture.1).round() as i32);
    match p_shape {
      Some((color, above)) => lay_over_shape(p_base, p_top, offset, color, above, p_mode, opacity),
      None => lay_over(p_base, p_top, offset, p_mode, opacity),
    }
    return;
  }
  if opacity == 0.0 || !placed_overlaps(p_base, p_top, &p_placement) {
    return;
  }
  if p_mode.shader_index().is_some() && gpu_ready() {
    let (width, height) = p_base.dimensions::<u32>();
    *p_base = Image::from_deferred(
      width,
      height,
      Arc::new(Recipe {
        width,
        height,
        node: Node::BlendPlaced { base: p_base.clone(), top: p_top.clone(), placement: p_placement, mode: p_mode, opacity, shape: p_shape },
      }),
    );
    return;
  }
  match p_shape {
    Some((color, above)) => lay_placed_on_cpu(p_base, &silhouette_on_cpu(p_top, color, above), &p_placement, p_mode, opacity, Hardware::Auto),
    None => lay_placed_on_cpu(p_base, p_top, &p_placement, p_mode, opacity, Hardware::Auto),
  }
}

/// What the GPU's blend of a placed picture makes, made by the CPU: the picture scaled and turned, then blended where its middle goes.
fn lay_placed_on_cpu(
  p_base: &mut Image, p_top: &Image, p_placement: &Placement, p_mode: BlendMode, p_opacity: f32, p_hardware: Hardware,
) {
  let rotation = (p_placement.rotation != 0.0).then_some(p_placement.rotation);
  let (picture, middle) = placed_picture(p_top, p_placement.middle_in_picture, p_placement.scale, rotation, p_hardware);
  let offset = (
    (p_placement.middle_in_base.0 - middle.0).round() as i32,
    (p_placement.middle_in_base.1 - middle.1).round() as i32,
  );
  lay_over(p_base, &picture, offset, p_mode, p_opacity);
}

/// Like [`lay_over`], but what is laid is the flat shape of `p_top` in `p_color` (an alpha above `p_solid_above` is solid), as [`silhouette`]
/// makes it, so a shadow's shape is not a picture of its own that is made, read back and given to the GPU again: it is read from the picture
/// as it is blended.
///
/// [`silhouette`]: crate::layers::silhouette
pub fn lay_over_shape(
  p_base: &mut Image, p_top: &Image, p_offset: (i32, i32), p_color: [u8; 3], p_solid_above: u8, p_mode: BlendMode, p_opacity: f32,
) {
  let opacity = p_opacity.clamp(0.0, 1.0);
  if opacity == 0.0 || !overlaps(p_base, p_top, p_offset) {
    return;
  }
  if p_mode.shader_index().is_none() || !gpu_ready() {
    lay_over(p_base, &silhouette_on_cpu(p_top, p_color, p_solid_above), p_offset, p_mode, opacity);
    return;
  }
  let (width, height) = p_base.dimensions::<u32>();
  *p_base = Image::from_deferred(
    width,
    height,
    Arc::new(Recipe {
      width,
      height,
      node: Node::Blend {
        base: p_base.clone(),
        top: p_top.clone(),
        offset: p_offset,
        mode: p_mode,
        opacity,
        shape: Some((p_color, p_solid_above)),
      },
    }),
  );
}

/// The passes that blend `p_top` over an image, with its top left corner at `p_offset`. The top is read as a texture, from where the GPU made it
/// when it is still waiting (see [`with_top`]), and as its pixels otherwise.
fn top_passes(
  p_top: &Image, p_offset: (i32, i32), p_mode: BlendMode, p_opacity: f32, p_shape: Option<([u8; 3], u8)>,
) -> Option<Vec<GpuPass>> {
  let mode = p_mode.shader_index()?;
  // The ink: the color and, one more than the alpha above which the shape is solid, or 0 to read the top as it is.
  let ink = p_shape.map_or([0u32; 4], |(color, above)| [color[0] as u32, color[1] as u32, color[2] as u32, above as u32 + 1]);
  // A top that is one color is written by the shader, over the area it would cover: no texture, and no run of its own to make it.
  let flat = flat_color_of(p_top);
  let (width, height) = p_top.dimensions::<u32>();
  let solid_color = flat.map_or([0u32; 4], |color| [color.r as u32, color.g as u32, color.b as u32, color.a as u32]);
  let solid_size = if flat.is_some() { [width, height, 1, 0] } else { [0u32; 4] };
  let pass = GpuPass::new(
    concat!(include_str!("../combine/blend_modes.wgsl"), include_str!("../combine/blend.wgsl")),
    [
      p_opacity.to_le_bytes().to_vec(),
      mode.to_le_bytes().to_vec(),
      p_offset.0.to_le_bytes().to_vec(),
      p_offset.1.to_le_bytes().to_vec(),
      ink.iter().flat_map(|value| value.to_le_bytes()).collect(),
      solid_color.iter().flat_map(|value| value.to_le_bytes()).collect(),
      solid_size.iter().flat_map(|value| value.to_le_bytes()).collect(),
    ]
    .concat(),
  )
  .with_window();
  if flat.is_some() {
    // The pipeline reads a texture at binding 3 either way; for a flat color it is one pixel that the shader does not look at.
    static NOTHING: OnceLock<Arc<[u8]>> = OnceLock::new();
    let nothing = NOTHING.get_or_init(|| Arc::from(vec![0u8; 4]));
    return Some(vec![pass.with_aux(GpuAux { width: 1, height: 1, rgba: Arc::clone(nothing) })]);
  }
  Some(vec![with_top(pass, p_top)])
}

/// The GPU run for `p_image`, following its recipes down to the first image that already has pixels.
fn plan(p_image: &Image) -> Option<Plan> {
  match recipe_of(p_image) {
    // An effect with no shader is where the run starts: it is made by the CPU, a part at a time, and the passes go over it.
    Some(Recipe { node: Node::Effect { effect, .. }, .. }) if effect.0.gpu().is_none() => Some(Plan {
      root: p_image.clone(),
      passes: Vec::new(),
    }),
    Some(recipe) => plan_of(recipe),
    // Not a recipe, or one that already made its pixels: it is the pixels the run starts from.
    None => Some(Plan {
      root: p_image.clone(),
      passes: Vec::new(),
    }),
  }
}

/// The GPU run for an image that is still a recipe: the pixels it starts from and the passes over them, in order. For a surface
/// that can draw the run itself, so the picture never goes through the CPU. `None` for an image that has its pixels, and for
/// one with a step that has no shader.
pub fn gpu_run(p_image: &Image) -> Option<(Image, Vec<Vec<GpuPass>>)> {
  recipe_of(p_image)?;
  plan(p_image).map(|plan| (plan.root, plan.passes))
}

impl Recipe {
  /// The pixels from the GPU, or `None` when it is not available or fails.
  fn on_gpu(&self) -> Option<Vec<u8>> {
    let provider = ready_gpu_provider(Hardware::Auto)?;
    let plan = plan_of(self)?;
    let _timing = timing(SLOW, || format!("a GPU run read back to the CPU, {}x{}, {} steps", self.width, self.height, plan.passes.len()));
    let (width, height) = plan.root.dimensions::<u32>();
    (provider.process)(&plan.passes, width, height, plan.root.rgba()).ok()
  }

  /// The pixels from the CPU. Always works.
  fn on_cpu(&self) -> Vec<u8> {
    let _timing = timing(Duration::ZERO, || format!("CPU FALLBACK: a {}x{} picture made on the CPU, not the GPU", self.width, self.height));
    match &self.node {
      Node::Generated(generator) => generator.render(self.width, self.height).into_rgba_vec(),
      Node::Effect { base, effect } => {
        let mut result = base.clone();
        effect.0.process(&mut result);
        result.into_rgba_vec()
      }
      Node::Blend {
        base,
        top,
        offset,
        mode,
        opacity,
        shape,
      } => {
        let mut result = base.clone();
        match shape {
          Some((color, above)) => blend(&silhouette_on_cpu(top, *color, *above)).with_offset(*offset).with_mode(*mode).with_opacity(*opacity).apply(&mut result),
          None => blend(top).with_offset(*offset).with_mode(*mode).with_opacity(*opacity).apply(&mut result),
        }
        result.into_rgba_vec()
      }
      Node::BlendPlaced { base, top, placement, mode, opacity, shape } => {
        // The CPU is what runs when the GPU cannot, so nothing here asks the GPU again.
        let mut result = base.clone();
        let rotation = (placement.rotation != 0.0).then_some(placement.rotation);
        let flat;
        let top = match shape {
          Some((color, above)) => {
            flat = silhouette_on_cpu(top, *color, *above);
            &flat
          }
          None => top,
        };
        let (picture, middle) = placed_picture(top, placement.middle_in_picture, placement.scale, rotation, Hardware::Cpu);
        let offset = ((placement.middle_in_base.0 - middle.0).round() as i32, (placement.middle_in_base.1 - middle.1).round() as i32);
        blend(&picture).with_offset(offset).with_mode(*mode).with_opacity(*opacity).apply(&mut result);
        result.into_rgba_vec()
      }
    }
  }
}

/// The GPU run for a recipe.
fn plan_of(p_recipe: &Recipe) -> Option<Plan> {
  match &p_recipe.node {
    Node::Generated(generator) => Some(Plan {
      root: Image::new(p_recipe.width, p_recipe.height),
      passes: vec![generator.passes(p_recipe.width, p_recipe.height)?],
    }),
    Node::Effect { base, effect } => {
      let mut plan = plan(base)?;
      let passes = effect.0.gpu()?.passes(p_recipe.width, p_recipe.height);
      if !passes.is_empty() {
        plan.passes.push(passes);
      }
      Some(plan)
    }
    Node::Blend {
      base,
      top,
      offset,
      mode,
      opacity,
      shape,
    } => {
      let mut plan = plan(base)?;
      plan.passes.push(top_passes(top, *offset, *mode, *opacity, *shape)?);
      Some(plan)
    }
    Node::BlendPlaced { base, top, placement, mode, opacity, shape } => {
      let mut plan = plan(base)?;
      plan.passes.push(vec![with_top(placed_blend_pass(placement, mode.shader_index()?, *opacity, *shape), top)]);
      Some(plan)
    }
  }
}

impl DeferredPixels for Recipe {
  fn render(&self) -> Vec<u8> {
    self.on_gpu().unwrap_or_else(|| self.on_cpu())
  }

  fn region(&self, p_level: u32, p_left: i32, p_top: i32, p_width: u32, p_height: u32) -> Option<Vec<u8>> {
    // Only an effect run by the CPU can be made a part at a time here; the rest of the recipes are made whole.
    let Node::Effect { base, effect } = &self.node else { return None };
    if effect.0.positional() || p_width == 0 || p_height == 0 {
      return None;
    }
    // At another level the effect is worked out again for that size, and one that cannot is made whole.
    let scaled = if p_level == 0 { None } else { Some(effect.0.at_level(p_level)?) };
    let effect = scaled.as_ref().unwrap_or(&effect.0);
    // Past the edge of the picture is the edge of what the effect made, so the effect runs on the part inside the picture
    // (at least a column and a row of it) and the edge is repeated outward after.
    let (level_width, level_height) = level_size(self.width, self.height, p_level);
    let first_column = p_left.clamp(0, level_width as i32 - 1);
    let first_row = p_top.clamp(0, level_height as i32 - 1);
    let last_column = (p_left + p_width as i32 - 1).clamp(first_column, level_width as i32 - 1);
    let last_row = (p_top + p_height as i32 - 1).clamp(first_row, level_height as i32 - 1);
    let (inside_width, inside_height) = ((last_column - first_column + 1) as u32, (last_row - first_row + 1) as u32);
    // The pixels around it that the effect reads, so the edge of the part is what it would be in the whole picture.
    let pad = effect.padding().max(0) as u32;
    let (width, height) = (inside_width + 2 * pad, inside_height + 2 * pad);
    let around = base.region(p_level, first_column - pad as i32, first_row - pad as i32, width, height);
    let mut part = Image::new_from_pixels(width, height, around, Channels::RGBA);
    effect.process(&mut part);
    let made = copy_clamped(part.rgba(), width, height, pad as i32, pad as i32, inside_width, inside_height);
    Some(copy_clamped(&made, inside_width, inside_height, p_left - first_column, p_top - first_row, p_width, p_height))
  }

  fn as_any(&self) -> &dyn Any {
    self
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::Color;
  use crate::image::effect::{Effect, Options, deferred};
  use crate::image::gpu::{GPU_PROVIDER_LOCK, GpuProvider, clear_gpu_provider, register_gpu_provider};
  use std::sync::atomic::{AtomicUsize, Ordering};

  static RUNS: AtomicUsize = AtomicUsize::new(0);
  static PASSES: AtomicUsize = AtomicUsize::new(0);

  /// A generator that paints one color, and has a "shader" so the fake GPU below can be asked to run it.
  #[derive(Debug)]
  struct Flat(Color);

  impl Generator for Flat {
    fn render(&self, p_width: u32, p_height: u32) -> Image {
      Image::new_from_color(p_width, p_height, self.0)
    }

    fn passes(&self, _p_width: u32, _p_height: u32) -> Option<Vec<GpuPass>> {
      Some(vec![GpuPass::new("flat", [])])
    }
  }

  /// A GPU that answers every run with a marker color, and counts the runs and the passes it was given.
  fn fake_gpu() {
    RUNS.store(0, Ordering::SeqCst);
    PASSES.store(0, Ordering::SeqCst);
    register_gpu_provider(GpuProvider {
      wait_until_ready: || true,
      process: |effects, width, height, _pixels| {
        RUNS.fetch_add(1, Ordering::SeqCst);
        PASSES.fetch_add(effects.len(), Ordering::SeqCst);
        Ok([9u8, 8, 7, 255].repeat((width * height) as usize))
      },
      new_session: || Err("no session".to_string()),
    });
  }

  /// A GPU that is there but fails every run.
  fn broken_gpu() {
    register_gpu_provider(GpuProvider {
      wait_until_ready: || true,
      process: |_effects, _width, _height, _pixels| Err("the GPU went away".to_string()),
      new_session: || Err("no session".to_string()),
    });
  }

  fn photo() -> Image {
    Image::new_from_color(4, 3, Color::from_rgba(200, 100, 50, 255))
  }

  #[test]
  fn without_a_gpu_the_work_is_done_at_once_and_the_image_is_ordinary() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    clear_gpu_provider();
    let top = generated(4, 3, Arc::new(Flat(Color::from_rgba(0, 0, 0, 255))));
    assert!(top.deferred().is_none());
    let result = blended(&photo(), &top, BlendMode::Normal, 0.5);
    assert!(result.deferred().is_none());
    assert_eq!(result.get_pixel(0, 0), Some((100, 50, 25, 255)));
  }

  #[test]
  fn with_a_gpu_a_chain_stays_deferred_and_runs_once_as_one_chain() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    fake_gpu();
    let top = generated(4, 3, Arc::new(Flat(Color::from_rgba(0, 0, 0, 255))));
    let once = blended(&photo(), &top, BlendMode::Normal, 1.0);
    let twice = blended(&once, &top, BlendMode::Normal, 0.5);
    assert!(top.deferred().is_some() && once.deferred().is_some() && twice.deferred().is_some());
    assert_eq!(RUNS.load(Ordering::SeqCst), 0, "nothing runs until the pixels are read");
    assert_eq!(twice.get_pixel(0, 0), Some((9, 8, 7, 255)));
    assert_eq!(twice.get_pixel(1, 1), Some((9, 8, 7, 255)));
    // The top is handed to the shader as pixels, so it is made once (one run, one step), and then the two blends over the
    // photo are the one chain (one run, two steps).
    assert_eq!(
      RUNS.load(Ordering::SeqCst),
      2,
      "the top once, and one run for the whole chain however often it is read"
    );
    assert_eq!(PASSES.load(Ordering::SeqCst), 3, "one step for the top, and the two blends as two steps of one run");
    clear_gpu_provider();
  }

  #[test]
  fn a_gpu_that_fails_falls_back_to_the_cpu_and_gives_the_same_picture() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    broken_gpu();
    let top = generated(4, 3, Arc::new(Flat(Color::from_rgba(0, 0, 0, 255))));
    let result = blended(&photo(), &top, BlendMode::Normal, 0.5);
    assert!(result.deferred().is_some());
    assert_eq!(result.get_pixel(3, 2), Some((100, 50, 25, 255)));
    clear_gpu_provider();
  }

  /// An effect that sets the red channel to 99, with a "shader" for the fake GPU.
  #[derive(Clone)]
  struct Red99 {
    options: Options,
  }

  impl Effect for Red99 {
    fn options(&self) -> &Options {
      &self.options
    }

    fn options_mut(&mut self) -> &mut Options {
      &mut self.options
    }

    fn cpu_processor(&self, p_image: &mut Image) {
      let mut pixels = p_image.to_rgba_vec();
      pixels.chunks_exact_mut(4).for_each(|pixel| pixel[0] = 99);
      p_image.set_rgba(pixels);
    }

    fn gpu_processor(&self) -> Option<&dyn crate::image::gpu::GpuProcessor> {
      Some(self)
    }
  }

  impl crate::image::gpu::GpuProcessor for Red99 {
    fn passes(&self, _p_width: u32, _p_height: u32) -> Vec<GpuPass> {
      vec![GpuPass::new("red99", [])]
    }
  }

  fn red_99() -> Red99 {
    Red99 { options: None }
  }

  #[test]
  fn an_effect_applied_to_a_deferred_target_waits_and_runs_once_with_the_blends() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    fake_gpu();
    let mut image = photo();
    red_99().apply(deferred(&mut image));
    assert!(image.deferred().is_some());
    let top = Image::new_from_color(4, 3, Color::from_rgba(0, 0, 0, 255));
    let result = blended(&image, &top, BlendMode::Normal, 0.5);
    assert_eq!(RUNS.load(Ordering::SeqCst), 0, "nothing runs until the pixels are read");
    let (root, passes) = gpu_run(&result).expect("a run");
    assert_eq!(root.get_pixel(0, 0), Some((200, 100, 50, 255)), "it starts from the photo's own pixels");
    assert_eq!(passes.len(), 2, "the effect, then the blend, as one run");
    assert_eq!(result.get_pixel(0, 0), Some((9, 8, 7, 255)));
    assert_eq!(PASSES.load(Ordering::SeqCst), 2);
    clear_gpu_provider();
  }

  #[test]
  fn a_deferred_effect_gives_the_cpu_pixels_when_the_gpu_fails_and_when_there_is_none() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    broken_gpu();
    let mut image = photo();
    red_99().apply(deferred(&mut image));
    assert!(image.deferred().is_some());
    assert_eq!(image.get_pixel(1, 1), Some((99, 100, 50, 255)));
    clear_gpu_provider();
    let mut plain = photo();
    red_99().apply(deferred(&mut plain));
    assert!(plain.deferred().is_some(), "with no GPU the effect still waits, and the CPU does it when it is looked at");
    assert_eq!(plain.get_pixel(1, 1), Some((99, 100, 50, 255)));
  }

  #[test]
  fn an_effect_with_an_area_or_set_to_the_cpu_is_applied_at_once() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    fake_gpu();
    let mut in_an_area = photo();
    red_99().with_area(crate::Area::rect((0.0, 0.0), (2.0, 2.0))).apply(deferred(&mut in_an_area));
    assert!(in_an_area.deferred().is_none());
    let mut on_the_cpu = photo();
    red_99().with_hardware(Hardware::Cpu).apply(deferred(&mut on_the_cpu));
    assert!(on_the_cpu.deferred().is_none());
    assert_eq!(on_the_cpu.get_pixel(0, 0), Some((99, 100, 50, 255)));
    clear_gpu_provider();
  }

  #[test]
  fn a_top_of_any_size_at_any_offset_waits_for_the_gpu_and_no_opacity_or_no_overlap_changes_nothing() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    fake_gpu();
    let small = Image::new_from_color(2, 2, Color::from_rgba(0, 0, 0, 255));
    assert!(blended(&photo(), &small, BlendMode::Normal, 1.0).deferred().is_some(), "a smaller top is a step of the chain");
    assert!(laid(&photo(), &small, (3, 2), BlendMode::Normal, 1.0).deferred().is_some(), "and so is one that hangs over an edge");
    let flat = Image::new_from_color(4, 3, Color::from_rgba(0, 0, 0, 255));
    assert_eq!(blended(&photo(), &flat, BlendMode::Normal, 0.0).get_pixel(0, 0), Some((200, 100, 50, 255)));
    // A top that is entirely off the base is nothing to do: the base comes back as it was, not as a step.
    for offset in [(4, 0), (0, 3), (-2, 0), (0, -2), (100, 100)] {
      assert!(laid(&photo(), &small, offset, BlendMode::Normal, 1.0).deferred().is_none(), "{offset:?} misses the base");
    }
    assert_eq!(RUNS.load(Ordering::SeqCst), 0);
    clear_gpu_provider();
  }

  #[test]
  fn a_top_laid_at_an_offset_gives_the_cpu_blend_at_that_offset_with_and_without_a_gpu() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let top = Image::new_from_color(2, 2, Color::from_rgba(0, 0, 0, 255));
    for offset in [(0, 0), (1, 1), (3, 2), (-1, -1)] {
      let mut expected = photo();
      blend(&top).with_offset(offset).with_opacity(0.5).apply(&mut expected);
      clear_gpu_provider();
      assert_eq!(laid(&photo(), &top, offset, BlendMode::Normal, 0.5).rgba(), expected.rgba(), "no GPU, {offset:?}");
      broken_gpu();
      let waiting = laid(&photo(), &top, offset, BlendMode::Normal, 0.5);
      assert_eq!(waiting.rgba(), expected.rgba(), "a GPU that fails, {offset:?}");
      let mut in_place = photo();
      lay_over(&mut in_place, &top, offset, BlendMode::Normal, 0.5);
      assert_eq!(in_place.rgba(), expected.rgba(), "in place, {offset:?}");
    }
    clear_gpu_provider();
  }

  #[test]
  fn a_layer_is_uploaded_once_however_often_the_picture_it_is_in_is_made_again() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    fake_gpu();
    let layer = Image::new_from_color(3, 3, Color::from_rgba(0, 0, 0, 255));
    let first = laid(&photo(), &layer, (0, 0), BlendMode::Normal, 1.0);
    let second = laid(&photo(), &layer, (1, 0), BlendMode::Normal, 0.5);
    let (_, first_passes) = gpu_run(&first).expect("a run");
    let (_, second_passes) = gpu_run(&second).expect("a run");
    let (a, b) = (first_passes[0][0].aux.as_ref().unwrap(), second_passes[0][0].aux.as_ref().unwrap());
    assert!(Arc::ptr_eq(&a.rgba, &b.rgba), "the same pixels are handed over again and not copied, so the GPU keeps what it has");
    clear_gpu_provider();
  }

  /// An effect with no shader that sets each pixel to the one to its right (the last column keeps its own), so it reads one
  /// pixel around the one it changes and needs a pixel of padding at the edge of a part. A level at half the size shifts by
  /// the same one pixel there, which is what makes a test of the levels easy to follow.
  #[derive(Clone)]
  struct ShiftLeft {
    options: Options,
  }

  impl Effect for ShiftLeft {
    fn options(&self) -> &Options {
      &self.options
    }

    fn options_mut(&mut self) -> &mut Options {
      &mut self.options
    }

    fn padding(&self) -> i32 {
      1
    }

    fn cpu_processor(&self, p_image: &mut Image) {
      let (width, height) = p_image.dimensions::<usize>();
      let before = p_image.to_rgba_vec();
      let mut after = before.clone();
      for y in 0..height {
        for x in 0..width {
          let from = (y * width + (x + 1).min(width - 1)) * 4;
          after[(y * width + x) * 4..(y * width + x) * 4 + 4].copy_from_slice(&before[from..from + 4]);
        }
      }
      p_image.set_rgba(after);
    }

    fn for_level(&self, _p_level: u32) -> Option<Arc<dyn CpuProcessor>> {
      Some(Arc::new(self.clone()))
    }
  }

  /// An effect that says nothing about how it works at another size.
  #[derive(Clone)]
  struct Unscaled(ShiftLeft);

  impl Effect for Unscaled {
    fn options(&self) -> &Options {
      self.0.options()
    }

    fn options_mut(&mut self) -> &mut Options {
      self.0.options_mut()
    }

    fn padding(&self) -> i32 {
      1
    }

    fn cpu_processor(&self, p_image: &mut Image) {
      self.0.cpu_processor(p_image);
    }
  }

  /// A `p_width` x `p_height` image whose red is its column and green its row.
  fn ramp(p_width: u32, p_height: u32) -> Image {
    let mut pixels = Vec::new();
    for y in 0..p_height {
      for x in 0..p_width {
        pixels.extend_from_slice(&[x as u8, y as u8, 100, 255]);
      }
    }
    Image::new_from_pixels(p_width, p_height, pixels, Channels::RGBA)
  }

  #[test]
  fn a_part_of_a_deferred_cpu_effect_is_what_the_whole_has_there_and_nothing_else_is_made() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    clear_gpu_provider();
    let base = ramp(8, 6);
    let mut whole = base.clone();
    ShiftLeft { options: None }.apply_to_image(&mut whole);
    let mut later = base.clone();
    ShiftLeft { options: None }.apply(deferred(&mut later));
    assert!(later.deferred().is_some());
    // Inside, across the right edge (where the whole keeps the last column), and reaching past the picture.
    for (left, top, width, height) in [(2, 1, 3, 2), (5, 0, 3, 3), (6, 4, 4, 4), (-2, -2, 4, 4)] {
      assert_eq!(
        later.region(0, left, top, width, height),
        whole.region(0, left, top, width, height),
        "the part at {left},{top} {width}x{height}"
      );
    }
    assert!(later.deferred().is_some(), "asking for parts did not make the picture");
  }

  #[test]
  fn a_chain_of_deferred_cpu_effects_gives_a_part_as_the_whole_does() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    clear_gpu_provider();
    let base = ramp(8, 6);
    let mut whole = base.clone();
    ShiftLeft { options: None }.apply_to_image(&mut whole);
    ShiftLeft { options: None }.apply_to_image(&mut whole);
    let mut later = base.clone();
    ShiftLeft { options: None }.apply(deferred(&mut later));
    ShiftLeft { options: None }.apply(deferred(&mut later));
    // The second effect needs a pixel past the part, and the first needs one past that.
    assert_eq!(later.region(0, 3, 2, 2, 2), whole.region(0, 3, 2, 2, 2));
    assert_eq!(later.region(0, 6, 5, 4, 3), whole.region(0, 6, 5, 4, 3));
  }

  #[test]
  fn a_zoomed_out_part_comes_from_the_effect_for_that_level_or_from_the_whole_picture() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    clear_gpu_provider();
    let base = ramp(8, 6);
    // An effect that knows its level is run on the level: the shift of one pixel is made on the halved picture.
    let mut known = base.clone();
    ShiftLeft { options: None }.apply(deferred(&mut known));
    let mut halved = ramp(8, 6);
    let halved_pixels = halved.region(1, 0, 0, 4, 3);
    let mut expected = Image::new_from_pixels(4, 3, halved_pixels, Channels::RGBA);
    ShiftLeft { options: None }.apply_to_image(&mut expected);
    assert_eq!(known.region(1, 0, 0, 4, 3), expected.to_rgba_vec());
    // One that does not is made whole, and its level is cut from that: the shift of one pixel, then halved.
    let mut unknown = base.clone();
    Unscaled(ShiftLeft { options: None }).apply(deferred(&mut unknown));
    let mut shifted = base.clone();
    ShiftLeft { options: None }.apply_to_image(&mut shifted);
    assert_eq!(unknown.region(1, 0, 0, 4, 3), shifted.region(1, 0, 0, 4, 3));
  }

  #[test]
  fn a_run_over_a_cpu_effect_starts_from_that_effect_and_keeps_the_shaders_after_it() {
    let _guard = GPU_PROVIDER_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    fake_gpu();
    let mut image = photo();
    ShiftLeft { options: None }.apply(deferred(&mut image));
    red_99().apply(deferred(&mut image));
    let (root, passes) = gpu_run(&image).expect("a run");
    assert!(root.deferred().is_some(), "the root is the CPU effect, which is made a part at a time");
    assert_eq!(passes.len(), 1, "only the shader is left to run over it");
    // Reading the whole thing runs the CPU effect, then the shader over it.
    assert_eq!(image.get_pixel(0, 0), Some((9, 8, 7, 255)));
    clear_gpu_provider();
  }
}
