//! The internal canvas implementation.

use abra_core::BlendMode;
use abra_core::Image;
use abra_core::IntoNumber;
use abra_core::Resolution;
use abra_core::WriterOptions;
use abra_core::image::gpu::Hardware;
use abra_core::image::recipe::{gpu_ready, lay_over, lay_over_placed};
use abra_core::{Placement, placed_picture};
use abra_core::layers::{MaskTexture, adjust, multiply_alpha};
use abra_core::image::image_ext::*;
use abra_core::writer;
use mask::Mask;
use abra_core::{ResizeTarget, Size, TransformAlgorithm};
use abra_core::trace;
use std::time::Duration;
use std::cell::{Cell, RefCell};
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use crate::Anchor;
use crate::LayerEffects;
use crate::canvas::AddCanvasOptions;
use crate::canvas::Origin;

use super::layer_inner::{LayerInner, LayerOperation};
use super::options_new_layer::NewLayerOptions;

/// A canvas's "needs to compose again" mark, shared with its layers so that a layer can set it without taking the canvas's lock.
///
/// The lock order is canvas, then layer: composing holds the canvas's lock and takes each layer's. A layer that is being changed holds
/// its own lock, so if it then took the canvas's lock to set the mark, a change on one thread and a compose on another would each hold
/// the lock the other waits for, and both would wait forever. A shared flag needs no lock.
#[derive(Clone)]
pub(crate) struct DirtyFlag(Arc<AtomicBool>);

impl DirtyFlag {
  pub(crate) fn new(p_value: bool) -> Self {
    DirtyFlag(Arc::new(AtomicBool::new(p_value)))
  }

  pub(crate) fn get(&self) -> bool {
    self.0.load(Ordering::Acquire)
  }

  pub(crate) fn set(&self, p_value: bool) {
    self.0.store(p_value, Ordering::Release);
  }
}

/// How many bytes of scaled and turned pictures canvases keep for their parents, at most, all together. See [`set_placed_pictures_limit`].
static PLACED_LIMIT: AtomicUsize = AtomicUsize::new(768 * 1024 * 1024);
/// How many bytes of them are kept now.
static PLACED_BYTES: AtomicUsize = AtomicUsize::new(0);

/// Sets how many bytes of scaled and turned pictures canvases may keep, all together (768 MiB until it is set). A canvas that is scaled or
/// turned inside its parent keeps the picture it made for the parent, so when the parent is composed again for a change somewhere else it is
/// not scaled and turned again. A picture that does not fit in what is left is made again each time instead. 0 keeps none.
pub fn set_placed_pictures_limit(p_bytes: usize) {
  PLACED_LIMIT.store(p_bytes, Ordering::Relaxed);
}

/// What identifies a scaled and turned picture: the pixels it was made from, and the scale and the turn.
#[derive(Clone, Copy, PartialEq)]
struct PlacedKey {
  version: u64,
  scale: u32,
  rotation: Option<u32>,
}

/// A canvas's picture as its parent draws it: scaled and turned, with where the canvas's middle is in it.
struct PlacedPicture {
  key: PlacedKey,
  image: Image,
  middle: (f32, f32),
  /// Counted in `PLACED_BYTES` only when it was kept, and given back when it is dropped.
  kept_bytes: AtomicUsize,
}

impl Drop for PlacedPicture {
  fn drop(&mut self) {
    PLACED_BYTES.fetch_sub(self.kept_bytes.load(Ordering::Relaxed), Ordering::Relaxed);
  }
}

/// The internal canvas implementation - provides the mutable reference API.
pub(crate) struct CanvasInner<'a> {
  /// The unique identifier of the canvas.
  pub id: String,
  /// The name of the canvas.
  pub name: String,
  /// Child canvases in the canvas (store inner directly to avoid lifetime / Mutex invariance issues).
  pub(crate) canvases: Vec<Arc<Mutex<CanvasInner<'a>>>>,
  /// The layers in the canvas.
  pub layers: Vec<Arc<Mutex<LayerInner<'a>>>>,
  /// The width of the canvas.
  pub width: Cell<u32>,
  /// The height of the canvas.
  pub height: Cell<u32>,
  /// The physical pixel density of the document.
  pub resolution: Resolution,
  /// Whether this canvas explicitly overrides an inherited parent resolution.
  resolution_is_explicit: bool,
  /// The x position of the canvas within its parent.
  x: Cell<i32>,
  /// The y position of the canvas within its parent.
  y: Cell<i32>,
  /// This is the final image that is created by blending all the layers.
  pub result: Image,
  /// Whether the canvas has been manually resized and needs to skip update_canvas on save.
  needs_recompose: DirtyFlag,
  /// Whether how the canvas sits in its parent (position, rotation, scale, blend mode, opacity) changed since the parent last composed.
  /// The canvas's own picture does not depend on these, so only the parent has to compose again.
  placement_changed: Cell<bool>,
  /// Where the canvas's own top-left corner is in `result`: more than (0, 0) when its effects added room round it (a drop shadow reaches
  /// past the edge). The parent draws `result` that far up and to the left so the canvas itself is where it was placed.
  result_offset: Cell<(i32, i32)>,
  /// Whether the parent left this canvas out the last time it composed, because nothing of it could show (see [`Self::is_out_of_sight`]).
  /// A canvas that is left out is not brought up to date, and its changes do not make the parent compose again, until it is placed
  /// somewhere it shows.
  out_of_sight: Cell<bool>,
  /// The picture the parent drew for this canvas last time (scaled and turned), kept while the canvas's pixels, scale and turn are the same, so
  /// the parent composing again for a change elsewhere does not make it again. Only for a canvas that is scaled or turned.
  placed: RefCell<Option<Arc<PlacedPicture>>>,
  /// The anchor point for positioning relative to the parent canvas.
  anchor: Option<Anchor>,
  /// The rotation in degrees for positioning within the parent canvas.
  rotation: Cell<Option<f32>>,
  /// The factor the canvas is scaled by within the parent canvas, about its middle. 1 is its own size.
  scale: Cell<f32>,
  /// The blend mode to use when compositing this canvas into its parent.
  /// This mirrors LayerInner::blend_mode, but for a canvas group.
  pub blend_mode: BlendMode,
  /// When true, this canvas passes children through to the parent, rather than treating
  /// the canvas as a single flattened composite.
  pub pass_through: bool,
  /// Canvas opacity when composited into a parent.
  pub opacity: Cell<f32>,
  /// The origin point (anchor position within the canvas bounds).
  origin: Origin,
  /// The effects applied to the entire canvas.
  effects: LayerEffects<'a>,
  /// Limits where the canvas shows: multiplied into the composite of its layers and children, so it limits all of them.
  mask: Option<Mask>,
  /// The mask as the GPU is given it, made once when the mask is set.
  mask_texture: Option<Arc<MaskTexture>>,
}

impl<'a> CanvasInner<'a> {
  /// Creates a new canvas with the given name and an empty canvas of a size of 0x0.
  pub fn new(p_name: impl Into<String>) -> Self {
    let p_name = p_name.into();
    CanvasInner {
      id: uuid::Uuid::new_v4().to_string(),
      name: p_name.to_string(),
      result: Image::new(0, 0),
      canvases: vec![],
      layers: vec![],
      width: Cell::new(0),
      height: Cell::new(0),
      resolution: Resolution::default(),
      resolution_is_explicit: false,
      x: Cell::new(0),
      y: Cell::new(0),
      needs_recompose: DirtyFlag::new(true),
      placement_changed: Cell::new(false),
      out_of_sight: Cell::new(false),
      result_offset: Cell::new((0, 0)),
      placed: RefCell::new(None),
      anchor: None,
      rotation: Cell::new(None),
      scale: Cell::new(1.0),
      blend_mode: abra_core::BlendMode::Normal,
      pass_through: false,
      opacity: Cell::new(1.0),
      origin: Origin::default(),
      effects: LayerEffects::new(),
      mask: None,
      mask_texture: None,
    }
  }

  /// Creates a new project with the given name and a blank canvas with the given dimensions.
  pub fn new_blank(p_name: impl Into<String>, p_width: impl IntoNumber, p_height: impl IntoNumber) -> Self {
    let mut canvas = CanvasInner::new(&p_name.into());
    canvas.set_canvas_size(p_width, p_height);
    canvas
  }

  /// Creates a new project with the given name and a canvas from the image at the given path.
  /// The image is loaded from the path and used as the initial canvas content.
  /// The canvas size is set to the image dimensions and the image is added as the first layer.
  /// The layer is named "Background" by default.
  pub fn new_from_path(
    p_name: impl Into<String>, p_path: impl Into<String>, _options: impl Into<Option<NewLayerOptions>>,
  ) -> Self {
    let name = p_name.into();
    let image = Image::read(p_path.into()).expect("Failed to load image");
    let (width, height) = image.dimensions::<u32>();

    let mut canvas_inner = CanvasInner::new(&name);
    let layer = canvas_inner.add_layer(LayerInner::new(&name, Arc::new(image)));
    layer.lock().unwrap().set_name("Background");
    canvas_inner.set_canvas_size(width, height);
    canvas_inner
  }

  /// The canvas's "needs to compose again" mark, for a layer to set without taking the canvas's lock.
  pub(crate) fn dirty_flag(&self) -> DirtyFlag {
    self.needs_recompose.clone()
  }

  /// Marks the canvas as needing recomposition.
  pub fn mark_dirty(&self) {
    self.needs_recompose.set(true);
  }

  /// Whether the canvas, or any canvas inside it, has changed since it was last composed, or it has been moved, turned or otherwise
  /// placed differently in its parent since the parent last composed.
  pub fn is_dirty(&self) -> bool {
    self.placement_changed.get() || self.tree_is_dirty()
  }

  /// Whether this canvas's own picture is out of date: it, or a canvas inside it, has changed since it was last composed, or a canvas
  /// inside it is placed differently. A change inside a child canvas only marks that child, so the canvas above it has to look down
  /// the tree.
  fn tree_is_dirty(&self) -> bool {
    self.needs_recompose.get()
      || self.canvases.iter().any(|child| {
        let child = child.lock().unwrap();
        child.placement_changed.get() || (!child.out_of_sight.get() && child.tree_is_dirty())
      })
  }

  /// The four corners of this canvas as it sits in its parent, in the parent's pixels: moved to its position, scaled about its middle and
  /// turned about its middle, the way the parent draws it. They are the corners of the canvas's own picture, in the order top-left,
  /// top-right, bottom-right, bottom-left, so a turn carries each one round. A positive turn is clockwise.
  pub(crate) fn quad_in_parent(&self) -> abra_core::Quad {
    let (width, height) = self.dimensions::<u32>();
    let (width, height) = (width as f32, height as f32);
    let (x, y) = self.position();
    let (middle_x, middle_y) = (x as f32 + width / 2.0, y as f32 + height / 2.0);
    let (half_width, half_height) = (width * self.scale().max(0.0) / 2.0, height * self.scale().max(0.0) / 2.0);
    let (sin, cos) = self.rotation().unwrap_or(0.0).to_radians().sin_cos();
    let corner = |p_dx: f32, p_dy: f32| (middle_x + p_dx * cos - p_dy * sin, middle_y + p_dx * sin + p_dy * cos);
    abra_core::Quad::new(
      corner(-half_width, -half_height),
      corner(half_width, -half_height),
      corner(half_width, half_height),
      corner(-half_width, half_height),
    )
  }

  /// Whether this canvas, placed in a parent picture of the given size at `p_x`, `p_y` from its top-left corner, is certain not to
  /// show: it is invisible (opacity 0 or scale 0), or it lies wholly outside the parent. Its picture then need not be made or drawn.
  /// It errs towards false: the turned canvas is taken as its circle (it can lie anywhere in it), and a canvas with effects, which
  /// draw outside its edges, or one that is drawn straight into its parent, which its layers can reach outside of, is never left out.
  fn is_out_of_sight(&self, p_parent_width: u32, p_parent_height: u32, p_x: i32, p_y: i32) -> bool {
    let (width, height) = self.dimensions::<u32>();
    if width == 0 || height == 0 {
      return false;
    }
    let has_effects = !self.effects.drop_shadow.is_none() || !self.effects.stroke.is_none();
    let drawn_straight_in = self.pass_through() && self.rotation().is_none() && self.scale() == 1.0 && self.mask.is_none();
    if has_effects || drawn_straight_in {
      return false;
    }
    let (scale, rotates) = (self.scale().max(0.0), self.rotation().is_some());
    if self.opacity() <= 0.0 || scale == 0.0 {
      return true;
    }
    let (width, height) = (width as f32 * scale, height as f32 * scale);
    // Rounding when it is scaled and turned can move an edge by a pixel or two.
    let margin = 2.0;
    let (reach_x, reach_y) = if rotates {
      let reach = width.hypot(height) / 2.0;
      (reach, reach)
    } else {
      (width / 2.0, height / 2.0)
    };
    let (middle_x, middle_y) = (p_x as f32 + self.width.get() as f32 / 2.0, p_y as f32 + self.height.get() as f32 / 2.0);
    middle_x + reach_x + margin <= 0.0
      || middle_x - reach_x - margin >= p_parent_width as f32
      || middle_y + reach_y + margin <= 0.0
      || middle_y - reach_y - margin >= p_parent_height as f32
  }

  /// Queues proportional scaling for direct layers, then recurses into child canvases.
  pub(crate) fn rescale_tree(
    &mut self, p_scale_x: Option<f32>, p_scale_y: Option<f32>, p_algorithm: Option<TransformAlgorithm>,
  ) {
    let resolution = self.resolution;
    for layer_rc in &self.layers {
      let mut layer = layer_rc.lock().unwrap();
      layer.prepare_for_composition(resolution);
      let (old_width, old_height) = layer.dimensions::<u32>();
      let (old_x, old_y) = layer.position();
      let new_width = p_scale_x.map(|scale| (old_width as f32 * scale).round().max(1.0) as u32).unwrap_or(old_width);
      let new_height = p_scale_y.map(|scale| (old_height as f32 * scale).round().max(1.0) as u32).unwrap_or(old_height);
      let new_x = p_scale_x.map(|scale| (old_x as f32 * scale).round() as i32).unwrap_or(old_x);
      let new_y = p_scale_y.map(|scale| (old_y as f32 * scale).round() as i32).unwrap_or(old_y);

      layer.queue_operation(LayerOperation::Resize(ResizeTarget::Exact(Size::new(new_width, new_height)), p_algorithm));
      layer.set_position_internal(new_x, new_y);
    }

    for child_rc in &self.canvases {
      let mut child = child_rc.lock().unwrap();
      let (old_x, old_y) = child.position();
      let old_width = child.width.get();
      let old_height = child.height.get();
      let new_width = p_scale_x.map(|scale| (old_width as f32 * scale).round().max(1.0) as u32);
      let new_height = p_scale_y.map(|scale| (old_height as f32 * scale).round().max(1.0) as u32);
      let new_x = p_scale_x.map(|scale| (old_x as f32 * scale).round() as i32).unwrap_or(old_x);
      let new_y = p_scale_y.map(|scale| (old_y as f32 * scale).round() as i32).unwrap_or(old_y);

      child.rescale_tree(p_scale_x, p_scale_y, p_algorithm);
      if let Some(new_width) = new_width {
        child.width.set(new_width);
      }
      if let Some(new_height) = new_height {
        child.height.set(new_height);
      }
      child.set_global_position(new_x, new_y);
      child.mark_dirty();
    }
  }

  /// Sets this document's explicit resolution and propagates inheritance to children.
  pub fn set_resolution(&mut self, p_resolution: Resolution) {
    self.resolution_is_explicit = true;
    self.apply_resolution(p_resolution);
  }

  /// Inherits a parent resolution unless this canvas explicitly overrides it.
  fn inherit_resolution(&mut self, p_resolution: Resolution) {
    if !self.resolution_is_explicit {
      self.apply_resolution(p_resolution);
    }
  }

  fn apply_resolution(&mut self, p_resolution: Resolution) {
    self.resolution = p_resolution;
    self.result.set_resolution(p_resolution);
    for layer in &self.layers {
      layer.lock().unwrap().set_resolution(p_resolution);
    }
    for child in &self.canvases {
      child.lock().unwrap().inherit_resolution(p_resolution);
    }
    self.mark_dirty();
  }

  /// Adds a new layer to the canvas.
  pub fn add_layer(&mut self, mut p_layer: LayerInner<'a>) -> Arc<Mutex<LayerInner<'a>>> {
    p_layer.set_resolution(self.resolution);
    let layer_rc = Arc::new(Mutex::new(p_layer));
    self.layers.push(layer_rc.clone());
    self.mark_dirty();
    layer_rc.clone()
  }

  /// Adds a new adjustment layer to the canvas.
  pub fn add_adjustment_layer(
    &mut self, p_name: impl Into<String>, p_layer_type: crate::AdjustmentLayerType,
  ) -> Arc<Mutex<LayerInner<'a>>> {
    let name = p_name.into();
    let adjustment_layer = LayerInner::new_adjustment_layer(name, p_layer_type);
    let layer_rc = Arc::new(Mutex::new(adjustment_layer));
    self.layers.push(layer_rc.clone());
    self.mark_dirty();
    layer_rc.clone()
  }

  /// Deletes a layer by its ID.
  pub fn delete_layer_by_id(&mut self, p_layer_id: &str) -> &mut Self {
    self.layers.retain(|layer_rc| layer_rc.lock().unwrap().id() != p_layer_id);
    self.mark_dirty();
    self
  }

  /// Adds an already-wrapped child canvas with the given options.
  pub fn add_canvas_rc(
    &mut self, p_child_inner: Arc<Mutex<CanvasInner<'a>>>, p_options: impl Into<Option<AddCanvasOptions>>,
  ) {
    let p_options = p_options.into();
    p_child_inner.lock().unwrap().inherit_resolution(self.resolution);
    // Set canvas size from first child canvas
    if self.width.get() == 0 && self.height.get() == 0 {
      let child = p_child_inner.lock().unwrap();
      let (width, height) = child.dimensions::<u32>();
      if width > 0 && height > 0 {
        self.set_canvas_size(width, height);
      }
    }

    // Now that parent size is set, calculate and apply anchor positioning
    {
      let parent_width = self.width.get() as i32;
      let parent_height = self.height.get() as i32;

      let child_dims = p_child_inner.lock().unwrap().dimensions::<i32>();
      let child_width = child_dims.0;
      let child_height = child_dims.1;

      let positions = p_options.as_ref().and_then(|o| o.position);
      let (x, y) = if let Some((x, y)) = positions {
        (x, y)
      } else {
        let anchor = p_options.as_ref().and_then(|o| o.anchor).unwrap_or(Anchor::Center);
        let (x, y) = anchor.calculate_position(parent_width, parent_height, child_width, child_height);
        (x, y)
      };

      let mut child = p_child_inner.lock().unwrap();
      child.set_global_position(x, y);
      if let Some(rotation) = p_options.as_ref().and_then(|o| o.rotation) {
        child.set_rotation(Some(rotation));
      }
    }

    self.canvases.push(p_child_inner);
    self.mark_dirty();
  }

  /// Updates the canvas image by merging all the layers and child canvases into one image.
  pub fn update_canvas(&mut self) {
    let width = self.width.get();
    let height = self.height.get();

    // Skip if canvas has zero dimensions
    if width == 0 || height == 0 {
      return;
    }
    let _timing = trace::timing(Duration::from_millis(3), || {
      format!("composing canvas \"{}\" {}x{} ({} canvases, {} layers in it)", self.name, width, height, self.canvases.len(), self.layers.len())
    });

    // The mark is cleared before the layers are read, not after: a layer sets it without this canvas's lock, so a change made on another
    // thread while this runs sets it again and the next compose picks the change up. Cleared at the end, it would be lost.
    self.needs_recompose.set(false);
    // First pass: Apply anchors and update the child canvases whose own picture is out of date. A child that was only placed
    // differently (turned, scaled, moved) keeps the picture it has, which is drawn into this one below.
    // One after another, not side by side on rayon's workers: this canvas is locked while it composes, and a worker that waits for others takes
    // up other work meanwhile, which can be another compose of this same canvas, and then it waits for a lock it holds itself.
    let children_timing = trace::timing(Duration::from_millis(3), || format!("  the canvases inside \"{}\" made", self.name));
    for child_inner_rc in self.canvases.iter() {
      let mut child_inner = child_inner_rc.lock().unwrap();
      child_inner.apply_anchor_with_parent_dimensions(width as i32, height as i32);
      let (child_x, child_y) = child_inner.position();
      let out_of_sight = child_inner.is_out_of_sight(width, height, child_x, child_y);
      child_inner.out_of_sight.set(out_of_sight);
      if !out_of_sight && child_inner.tree_is_dirty() {
        child_inner.update_canvas();
      }
    }

    // Materialize text and transforms only after child attachment and resolution inheritance settle.
    for layer in &self.layers {
      layer.lock().unwrap().prepare_for_composition(self.resolution);
    }

    drop(children_timing);
    // A canvas that is only one plain layer the size of the canvas, laid at its corner, is that layer's picture: it is used as it is, so a
    // photo in its own canvas is not copied into a new picture, and the picture keeps the version it had, which the placed pictures and the
    // GPU's uploads are kept by.
    let whole_layer = if self.canvases.is_empty() && self.layers.len() == 1 && self.mask.is_none() {
      let mut layer = self.layers[0].lock().unwrap();
      let plain = layer.adjustment_type().is_none()
        && layer.is_visible()
        && layer.opacity() >= 1.0
        && layer.blend_mode() == BlendMode::Normal
        && layer.mask().is_none()
        && !layer.has_effects()
        && layer.dimensions::<u32>() == (width, height);
      if plain {
        let rendered = layer.apply_pending_effects();
        layer.apply_anchor_with_canvas_dimensions(width as i32, height as i32);
        (layer.position() == (0, 0) && rendered.dimensions::<u32>() == (width, height)).then_some(rendered)
      } else {
        None
      }
    } else {
      None
    };
    // Composite child canvases and local layers into the canvas (handles pass-through logic)
    let _blend_timing = trace::timing(Duration::from_millis(3), || format!("  the layers and canvases of \"{}\" blended", self.name));
    let mut canvas = match whole_layer {
      Some(picture) => (*picture).clone(),
      None => {
        let mut canvas = Image::new(width, height);
        self.composite_into(&mut canvas, 0, 0, false);
        canvas
      }
    };
    if let (Some(mask), Some(texture)) = (&self.mask, &self.mask_texture) {
      assert_eq!(mask.dimensions::<u32>(), canvas.dimensions::<u32>(), "mask must be the same size as the canvas");
      multiply_alpha(&mut canvas, texture);
    }

    // Note: local layers are already blended by composite_into in the pass-through path
    // Apply canvas-level effects (if any) to the composite
    let mut final_image = canvas;
    if !self.effects.drop_shadow.is_none() || !self.effects.stroke.is_none() {
      // We need to compute padding/offset and update origin/position as necessary.
      // offset currently unused; keep underscore to suppress unused variable warning while keeping layout
      let (img, offset, _content_dims) = self.effects.apply_with_offset(Arc::new(final_image)).into_tuple();
      // The offset is the room added before the content, where the canvas's own top-left corner is in the picture. The parent needs it
      // to put the canvas where it belongs, and not the picture, which is bigger than the canvas.
      self.result_offset.set(offset);
      final_image = (*img).clone();
    } else {
      self.result_offset.set((0, 0));
    }

    final_image.set_resolution(self.resolution);
    self.result = final_image;
    // Mark canvas as recomposed, with the placement of everything inside it drawn
    self.placement_changed.set(false);
    for child in &self.canvases {
      child.lock().unwrap().placement_changed.set(false);
    }
  }

  /// Composite this canvas' layers and children into the destination image, honoring pass-through.
  /// `p_offset_x` and `p_offset_y` are positions applied to the layers (accumulated parent offsets).
  /// `p_dest_has_content` is true when `p_dest` already holds pixels (a pass-through child drawn over its parent's), so even
  /// this canvas's first layer keeps its blend mode instead of being laid down as Normal on an empty image.
  pub fn composite_into(&self, p_dest: &mut Image, p_offset_x: i32, p_offset_y: i32, p_dest_has_content: bool) {
    // Composite child canvases first (so child layers can be behind local layers)
    for child_inner_rc in self.canvases.iter() {
      let child_inner = child_inner_rc.lock().unwrap();
      let (child_width, child_height) = child_inner.dimensions::<u32>();
      if child_width == 0 || child_height == 0 {
        continue;
      }

      let (child_x, child_y) = child_inner.position();
      let dest_x = p_offset_x + child_x;
      let dest_y = p_offset_y + child_y;
      let (dest_width, dest_height) = p_dest.dimensions::<u32>();
      if child_inner.is_out_of_sight(dest_width, dest_height, dest_x, dest_y) {
        continue;
      }

      if child_inner.pass_through() && child_inner.rotation().is_none() && child_inner.scale() == 1.0 && child_inner.mask.is_none() {
        // Composite child's layers directly into `dest` with accumulated offsets
        child_inner.composite_into(p_dest, dest_x, dest_y, true);
      } else {
        // Composite child's flattened result. The picture is the canvas's own pixels with the room its effects need round them (a shadow
        // reaches past the edge), and `result_offset` is where the canvas's own top-left corner is in it. Scaling and turning are about the
        // canvas's own middle, so that point is followed through them, and the picture is put where the middle of the canvas goes in the parent.
        let child_result = child_inner.get_result_image();
        let (scale, rotation) = (child_inner.scale(), child_inner.rotation());
        let child_blend = child_inner.blend_mode();
        let child_opacity = child_inner.opacity();
        let (offset_x, offset_y) = child_inner.result_offset.get();
        let middle = (offset_x as f32 + child_width as f32 / 2.0, offset_y as f32 + child_height as f32 / 2.0);
        // The picture as the parent draws it, made from the canvas's own pixels each time it is composed, so changing the scale never loses
        // quality, kept while its pixels, scale and turn are the same, so the parent composing again for a change elsewhere does not make it again.
        let placed_for = |p_scale: f32, p_rotation: Option<f32>| {
          let key = PlacedKey { version: child_result.version(), scale: p_scale.to_bits(), rotation: p_rotation.map(f32::to_bits) };
          let kept = child_inner.placed.borrow().as_ref().filter(|placed| placed.key == key).cloned();
          kept.unwrap_or_else(|| {
            let (picture, middle) = placed_picture(&child_result, middle, p_scale, p_rotation, Hardware::Auto);
            let (after_width, after_height) = picture.dimensions::<u32>();
            let made = Arc::new(PlacedPicture { key, image: picture, middle, kept_bytes: AtomicUsize::new(0) });
            // Kept for the next time, if it fits in what canvases may keep. A canvas that is neither scaled nor turned has nothing to keep.
            let bytes = after_width as usize * after_height as usize * 4;
            if (p_scale != 1.0 || p_rotation.is_some()) && PLACED_BYTES.load(Ordering::Relaxed) + bytes <= PLACED_LIMIT.load(Ordering::Relaxed) {
              PLACED_BYTES.fetch_add(bytes, Ordering::Relaxed);
              made.kept_bytes.store(bytes, Ordering::Relaxed);
              *child_inner.placed.borrow_mut() = Some(Arc::clone(&made));
            } else {
              *child_inner.placed.borrow_mut() = None;
            }
            made
          })
        };
        let middle_in_base = (dest_x as f32 + child_width as f32 / 2.0, dest_y as f32 + child_height as f32 / 2.0);
        if child_blend.shader_index().is_some() && gpu_ready() {
          // With a GPU the parent's blend scales and turns the picture as it draws it, so a new scale or turn is only different numbers over
          // the same pixels: nothing is resampled on the CPU, read back or uploaded again.
          lay_over_placed(
            p_dest,
            &child_result,
            Placement { middle_in_picture: middle, middle_in_base, scale, rotation: rotation.unwrap_or(0.0) },
            child_blend,
            child_opacity,
          );
        } else {
          let placed = placed_for(scale, rotation);
          let dest_x = (middle_in_base.0 - placed.middle.0).round() as i32;
          let dest_y = (middle_in_base.1 - placed.middle.1).round() as i32;
          lay_over(p_dest, &placed.image, (dest_x, dest_y), child_blend, child_opacity);
        }
      }
    }

    // Composite local layers into destination
    let canvas_dims = (self.width.get() as i32, self.height.get() as i32);
    let dest_has_content = p_dest_has_content || !self.canvases.is_empty();
    let mut first_layer = true;
    for layer in self.layers.iter() {
      let mut layer_ref = layer.lock().unwrap();
      if layer_ref.adjustment_type().is_some() {
        // An adjustment layer changes what is already composited beneath it instead of drawing its own pixels.
        let opacity = layer_ref.opacity().clamp(0.0, 1.0);
        if layer_ref.is_visible() && opacity > 0.0 {
          let (x0, y0) = layer_ref.position();
          // The effects and the mix are steps of the picture's chain with a GPU, and are done on its pixels without one.
          adjust(p_dest, layer_ref.live_effects(), opacity, layer_ref.mask_texture(), (p_offset_x + x0, p_offset_y + y0));
        }
        continue;
      }
      let rendered_image = layer_ref.apply_pending_effects();
      layer_ref.apply_anchor_with_canvas_dimensions(canvas_dims.0, canvas_dims.1);
      if layer_ref.is_visible() {
        let opacity = layer_ref.opacity().clamp(0.0, 1.0);
        let blend =
          if !dest_has_content && first_layer { abra_core::BlendMode::Normal } else { layer_ref.blend_mode() };
        let (x, y) = layer_ref.position();
        lay_over(p_dest, &rendered_image, (p_offset_x + x, p_offset_y + y), blend, opacity);
        first_layer = false;
      }
    }
  }

  /// Gets a clone of the result image.
  pub fn get_result_image(&self) -> Image {
    self.result.clone()
  }

  /// Resizes the canvas image to the given dimensions.
  pub fn set_canvas_size(&mut self, p_width: impl IntoNumber, p_height: impl IntoNumber) {
    let p_width: u32 = p_width.into();
    let p_height: u32 = p_height.into();
    self.result = Image::new(p_width, p_height);
    self.result.set_resolution(self.resolution);
    self.width.set(p_width);
    self.height.set(p_height);
  }

  /// Sets the position of the canvas to the given anchor point within its parent canvas.
  pub fn anchor_to_canvas(&mut self, p_anchor: Anchor) {
    self.anchor = Some(p_anchor);
  }

  /// Applies the stored anchor to position the canvas, given parent canvas dimensions
  pub fn apply_anchor_with_parent_dimensions(&mut self, p_parent_width: i32, p_parent_height: i32) {
    if let Some(anchor) = self.anchor {
      let (self_width, self_height) = self.dimensions::<i32>();
      let (x, y) = anchor.calculate_position(p_parent_width, p_parent_height, self_width, self_height);
      // Position the canvas directly at the calculated anchor position
      // The anchor calculation already handles proper centering/positioning
      self.x.set(x);
      self.y.set(y);
    }
  }

  /// Sets the global position of the canvas within its parent.
  pub fn set_global_position(&mut self, p_x: i32, p_y: i32) {
    self.x.set(p_x);
    self.y.set(p_y);
    self.placement_changed.set(true);
  }

  /// Gets the position of the canvas.
  pub fn position(&self) -> (i32, i32) {
    (self.x.get(), self.y.get())
  }

  /// Sets the rotation in degrees for the canvas within its parent.
  pub fn set_rotation(&mut self, p_degrees: impl Into<Option<f32>>) {
    self.rotation.set(p_degrees.into());
    self.placement_changed.set(true);
  }

  /// Sets the factor the canvas is scaled by within its parent, about its middle. 1 is its own size; a factor below 0 is 0.
  pub fn set_scale(&mut self, p_factor: f32) {
    self.scale.set(p_factor.max(0.0));
    self.placement_changed.set(true);
  }

  /// Gets the factor the canvas is scaled by within its parent.
  pub fn scale(&self) -> f32 {
    self.scale.get()
  }

  /// Gets the rotation in degrees for the canvas within its parent.
  pub fn rotation(&self) -> Option<f32> {
    self.rotation.get()
  }

  /// Sets the blend mode used when compositing this canvas into a parent.
  pub fn set_blend_mode(&mut self, p_blend: BlendMode) {
    self.blend_mode = p_blend;
    self.placement_changed.set(true);
  }

  /// Gets the blend mode used for compositing this canvas.
  pub fn blend_mode(&self) -> BlendMode {
    self.blend_mode
  }

  /// Sets whether this canvas is pass-through.
  pub fn set_pass_through(&mut self, p_pass: bool) {
    self.pass_through = p_pass;
    self.mark_dirty();
  }

  /// Gets whether this canvas is a pass-through group.
  pub fn pass_through(&self) -> bool {
    self.pass_through
  }

  /// Limits where the canvas shows. The mask is multiplied into the composite of everything in the canvas (white shows, black
  /// hides), so it must be the same size as the canvas. A masked canvas is composited as one picture even when it is
  /// pass-through. `None` removes it.
  pub fn set_mask(&mut self, p_mask: Option<Mask>) {
    self.mask_texture = p_mask.as_ref().map(|mask| Arc::new(MaskTexture::new(mask.plane().clone())));
    self.mask = p_mask;
    self.mark_dirty();
  }

  /// Sets the canvas opacity (0.0-1.0) when composited into the parent.
  pub fn set_opacity(&mut self, p_opacity: f32) {
    self.opacity.set(p_opacity.clamp(0.0, 1.0));
    self.placement_changed.set(true);
  }

  /// Gets the canvas opacity.
  pub fn opacity(&self) -> f32 {
    self.opacity.get()
  }

  /// Gets the dimensions of the canvas.
  pub fn dimensions<T>(&self) -> (T, T)
  where
    T: TryFrom<u32>,
    <T as TryFrom<u32>>::Error: std::fmt::Debug,
  {
    let width = T::try_from(self.width.get()).unwrap();
    let height = T::try_from(self.height.get()).unwrap();
    (width, height)
  }

  /// Sets the origin point (anchor position within the canvas bounds).
  pub fn set_origin(&mut self, p_origin: Origin) {
    self.origin = p_origin;
  }

  /// Gets the origin point (anchor position within the canvas bounds).
  pub fn origin(&self) -> Origin {
    self.origin.clone()
  }

  /// Flattens all layers in the canvas into a single layer.
  /// All layers will be merged into one layer and removed.
  pub fn flatten(&mut self) {
    self.update_canvas();
    let flattened_image = self.result.clone();
    self.layers.clear();
    let mut flattened_layer = LayerInner::new("Flattened Layer", Arc::new(flattened_image));
    flattened_layer.set_visible(true);
    self.add_layer(flattened_layer);
  }

  /// Saves the project to the given path.
  pub fn save(&mut self, p_path: impl Into<String>, p_options: impl Into<Option<WriterOptions>>) {
    let start = std::time::Instant::now();
    if self.tree_is_dirty() {
      self.update_canvas();
    }
    println!("Canvas recomposed in {:?}", start.elapsed());
    writer(p_path.into()).with_options(p_options).save(&self.result).expect("Failed to save canvas");
  }

  pub fn set_effects(&mut self, p_effects: crate::LayerEffects<'a>) {
    self.effects = p_effects;
    self.mark_dirty();
  }

  /// Converts the entire canvas into a single Image by flattening all layers and child canvases.
  pub fn as_image(&mut self) -> Image {
    if self.tree_is_dirty() {
      self.update_canvas();
    }
    self.result.clone()
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn placing_a_child_differently_composes_the_parent_but_not_the_child() {
    let gray = |value: u8| Arc::new(Image::new_from_color(4, 4, abra_core::Color::from_rgba(value, value, value, 255)));
    let mut root = CanvasInner::new_blank("root", 4, 4);
    let child = Arc::new(Mutex::new(CanvasInner::new_blank("child", 4, 4)));
    child.lock().unwrap().add_layer(LayerInner::new("inner", gray(50)));
    root.add_canvas_rc(child.clone(), None);
    root.update_canvas();
    assert!(!root.is_dirty());

    // The child's picture is replaced by a red one that nothing but a composition of the child would put back.
    child.lock().unwrap().result = Image::new_from_color(4, 4, abra_core::Color::from_rgba(255, 0, 0, 255));
    child.lock().unwrap().set_opacity(1.0);
    assert!(root.is_dirty(), "placing a child differently makes the parent dirty");
    root.update_canvas();
    assert_eq!(root.result.get_pixel(1, 1), Some((255, 0, 0, 255)), "the child kept its picture and the parent drew it");
    assert!(!root.is_dirty(), "composing the parent clears it");

    // A change to what is in the child composes the child again.
    child.lock().unwrap().add_layer(LayerInner::new("more", gray(180)));
    root.update_canvas();
    assert_eq!(root.result.get_pixel(1, 1), Some((180, 180, 180, 255)));
  }

  #[test]
  fn explicit_child_resolution_overrides_parent_inheritance() {
    let mut root = CanvasInner::new_blank("root", 100, 100);
    let child = Arc::new(Mutex::new(CanvasInner::new_blank("child", 50, 50)));
    child.lock().unwrap().set_resolution(Resolution::SCREEN);

    root.add_canvas_rc(child.clone(), None);
    root.set_resolution(Resolution::ART);

    assert_eq!(child.lock().unwrap().resolution, Resolution::SCREEN);
  }
}
