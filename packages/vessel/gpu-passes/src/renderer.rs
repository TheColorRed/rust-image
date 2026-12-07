//! Persistent GPU renderer.
//!
//! [`LiveRenderer`] keeps pipelines, textures and uniform buffers alive between frames, so re-rendering after a
//! parameter change only writes a few bytes and re-encodes the passes. Effects are given as [`GpuPass`]es; the
//! renderer knows nothing about specific effects.
use crate::context::{FORMAT, GpuContext, WORKGROUP_SIZE};
use crate::{GpuPass, GpuSession};
use anyhow::{Result, anyhow};

/// Smallest uniform buffer allocated, and the granularity buffers are rounded up to.
const UNIFORM_ALIGN: usize = 16;

/// A texture with its default view.
struct Target {
  texture: wgpu::Texture,
  view: wgpu::TextureView,
}

impl Target {
  fn new(p_ctx: &GpuContext, p_label: &str, p_width: u32, p_height: u32, p_usage: wgpu::TextureUsages) -> Target {
    Target::new_in(p_ctx, p_label, p_width, p_height, p_usage, FORMAT)
  }

  fn new_in(
    p_ctx: &GpuContext, p_label: &str, p_width: u32, p_height: u32, p_usage: wgpu::TextureUsages,
    p_format: wgpu::TextureFormat,
  ) -> Target {
    let texture = p_ctx.device.create_texture(&wgpu::TextureDescriptor {
      label: Some(p_label),
      size: wgpu::Extent3d {
        width: p_width,
        height: p_height,
        depth_or_array_layers: 1,
      },
      mip_level_count: 1,
      sample_count: 1,
      dimension: wgpu::TextureDimension::D2,
      format: p_format,
      usage: p_usage,
      view_formats: &[],
    });
    let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
    Target { texture, view }
  }

  fn write(&self, p_ctx: &GpuContext, p_width: u32, p_height: u32, p_rgba: &[u8]) {
    p_ctx.queue.write_texture(
      wgpu::TexelCopyTextureInfo {
        texture: &self.texture,
        mip_level: 0,
        origin: wgpu::Origin3d::ZERO,
        aspect: wgpu::TextureAspect::All,
      },
      p_rgba,
      wgpu::TexelCopyBufferLayout {
        offset: 0,
        bytes_per_row: Some(4 * p_width),
        rows_per_image: Some(p_height),
      },
      wgpu::Extent3d {
        width: p_width,
        height: p_height,
        depth_or_array_layers: 1,
      },
    );
  }
}

#[derive(Hash, PartialEq, Eq)]
pub(crate) struct PipelineKey {
  shader: &'static str,
  uniforms: bool,
  aux: bool,
  base: bool,
  window: bool,
  float_out: bool,
}

/// The format of the working texture a shader writes to its output at binding 1: `rgba32float` when the shader declares it
/// (`texture_storage_2d<rgba32float, write>`), and `rgba8unorm` otherwise. A pass that writes `rgba32float` keeps real numbers
/// (sums, means, variances) that 8 bits cannot hold, for a later pass to read. The shader says what it writes, so a pass needs
/// nothing more to ask for it.
fn writes_float(p_pass: &GpuPass) -> bool {
  p_pass.shader.contains("texture_storage_2d<rgba32float")
}

impl PipelineKey {
  fn of(p_pass: &GpuPass) -> PipelineKey {
    PipelineKey {
      shader: p_pass.shader,
      uniforms: !p_pass.uniforms.is_empty(),
      aux: p_pass.aux.is_some() || p_pass.aux_texture.is_some(),
      base: p_pass.base,
      window: p_pass.window,
      float_out: writes_float(p_pass),
    }
  }
}

#[derive(Clone)]
pub(crate) struct Pipeline {
  pipeline: wgpu::ComputePipeline,
  layout: wgpu::BindGroupLayout,
}

struct UniformSlot {
  buffer: wgpu::Buffer,
  size: usize,
}

struct AuxSlot {
  target: Target,
  width: u32,
  height: u32,
  rgba: std::sync::Arc<[u8]>,
}

/// Number of staging buffers readback rotates through unless [`LiveRenderer::with_readback_slots`] says otherwise, so a new
/// frame can be requested while earlier ones are still
/// being copied back.
const READBACK_SLOTS: usize = 3;

/// Puts `p_width` x `p_height` RGBA pixels on the GPU as a picture of their own (see [`GpuTexture`](crate::GpuTexture)), for passes of any run to read
/// with [`GpuPass::with_aux_texture`], so a picture many chains blend in is uploaded once and not once for each.
pub fn upload_picture(p_ctx: &GpuContext, p_width: u32, p_height: u32, p_rgba: &[u8]) -> Result<crate::GpuTexture> {
  if p_width == 0 || p_height == 0 || p_rgba.len() != (p_width as usize) * (p_height as usize) * 4 {
    return Err(anyhow!("expected {} bytes of RGBA for a {p_width}x{p_height} picture, got {}", (p_width as usize) * (p_height as usize) * 4, p_rgba.len()));
  }
  let target = Target::new(p_ctx, "live::picture", p_width, p_height, wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST);
  target.write(p_ctx, p_width, p_height, p_rgba);
  Ok(crate::GpuTexture::new(p_width, p_height, target.texture))
}

/// A finished frame from [`LiveRenderer::poll_frame`].
#[derive(Clone, Debug)]
pub struct Frame {
  /// Increases with every [`LiveRenderer::request_frame`], so a newer frame always has a larger id.
  pub id: u64,
  /// Width in pixels.
  pub width: u32,
  /// Height in pixels.
  pub height: u32,
  /// `width * height` RGBA pixels.
  pub pixels: Vec<u8>,
}

struct PendingFrame {
  id: u64,
  receiver: std::sync::mpsc::Receiver<std::result::Result<(), wgpu::BufferAsyncError>>,
  done: Option<std::result::Result<(), wgpu::BufferAsyncError>>,
  /// A newer frame has finished, so this one is discarded when it completes.
  stale: bool,
}

struct ReadbackSlot {
  buffer: wgpu::Buffer,
  pending: Option<PendingFrame>,
}

struct Readback {
  width: u32,
  height: u32,
  padded_row: usize,
  slots: Vec<ReadbackSlot>,
}

/// Where the last [`LiveRenderer::render`] left its result.
#[derive(Clone, Copy)]
enum Output {
  Source,
  Work(usize),
  /// The last pass changed the size of the image, and wrote `LiveRenderer::resized`.
  Resized,
}

/// Renders a source image through a chain of effects, each given as its [`GpuPass`]es, on the GPU, reusing every GPU resource across frames.
///
/// Typical live use:
/// 1. [`set_source`](Self::set_source) once when the image changes.
/// 2. [`render`](Self::render) whenever an effect parameter changes.
/// 3. Present [`output_texture`](Self::output_texture), or read the result back: [`read_pixels`](Self::read_pixels)
///    blocks and suits export, while [`request_frame`](Self::request_frame) and [`poll_frame`](Self::poll_frame) never
///    block and suit interactive editing.
pub struct LiveRenderer {
  ctx: GpuContext,
  source: Option<(Target, u32, u32)>,
  /// The two textures passes take turns writing: the second is only made for a chain of two passes or more, since a chain of one never writes it.
  work: [Option<Target>; 2],
  /// The working textures of the passes that write `rgba32float` (see `writes_float`), made when a chain has one.
  float_work: Option<[Target; 2]>,
  /// A copy of the image an effect started from, for passes that combine the effect's result with its input.
  base: Option<Target>,
  /// What a last pass with an `output` size writes, and that size. Made when a chain has one, and kept while its size stays.
  resized: Option<(Target, u32, u32)>,
  uniforms: Vec<Option<UniformSlot>>,
  aux: Vec<Option<AuxSlot>>,
  /// The views of the pictures that are already on the GPU, for the passes that read one, by their place in the frame.
  aux_views: Vec<Option<wgpu::TextureView>>,
  readback: Option<Readback>,
  next_frame: u64,
  output: Output,
  /// Where the next render's image sits in the photo, for the passes that ask: `[origin x, origin y, scale, scale y, photo
  /// width, photo height, 0, 0]`. Taken by the render; without it the image is the whole photo.
  window: Option<[f32; 8]>,
  window_buffer: Option<wgpu::Buffer>,
  readback_slots: usize,
}

impl LiveRenderer {
  /// Creates a renderer on the given context.
  pub fn new(p_ctx: GpuContext) -> LiveRenderer {
    LiveRenderer {
      ctx: p_ctx,
      source: None,
      work: [None, None],
      float_work: None,
      base: None,
      resized: None,
      uniforms: Vec::new(),
      aux: Vec::new(),
      aux_views: Vec::new(),
      readback: None,
      next_frame: 0,
      output: Output::Source,
      window: None,
      window_buffer: None,
      readback_slots: READBACK_SLOTS,
    }
  }

  /// How many staging buffers readback rotates through (at least one; the default is 3). More let a caller that reads back
  /// every frame have more in flight at once, at the cost of memory for each; one means a frame waits for the one before.
  /// Set it before the first [`request_frame`](Self::request_frame).
  pub fn with_readback_slots(mut self, p_slots: usize) -> Self {
    self.readback_slots = p_slots.max(1);
    self
  }

  /// The context this renderer runs on.
  pub fn context(&self) -> &GpuContext {
    &self.ctx
  }

  /// The number of distinct shaders compiled so far.
  pub fn cached_pipelines(&self) -> usize {
    self.ctx.pipelines.lock().map_or(0, |pipelines| pipelines.len())
  }

  /// The source image size, or `None` before [`set_source`](Self::set_source).
  pub fn size(&self) -> Option<(u32, u32)> {
    self.source.as_ref().map(|(_, width, height)| (*width, *height))
  }

  /// The size of what the last [`render`](Self::render) made: the source's size, unless the chain ended with a pass that has an
  /// [`output`](GpuPass::output) size. `None` before [`set_source`](Self::set_source).
  pub fn output_size(&self) -> Option<(u32, u32)> {
    match self.output {
      Output::Resized => self.resized.as_ref().map(|(_, width, height)| (*width, *height)),
      Output::Source | Output::Work(_) => self.size(),
    }
  }

  /// Uploads the image that effects are applied to. Working textures are only reallocated when the size changes.
  /// - `p_rgba`: `p_width * p_height` RGBA pixels.
  pub fn set_source(&mut self, p_width: u32, p_height: u32, p_rgba: &[u8]) -> Result<()> {
    if p_width == 0 || p_height == 0 {
      return Err(anyhow!("image must not be empty"));
    }
    if p_rgba.len() != (p_width as usize) * (p_height as usize) * 4 {
      return Err(anyhow!(
        "expected {} bytes of RGBA, got {}",
        (p_width as usize) * (p_height as usize) * 4,
        p_rgba.len()
      ));
    }
    self.ensure_size(p_width, p_height);
    if let Some((target, width, height)) = &self.source {
      target.write(&self.ctx, *width, *height, p_rgba);
    }
    self.output = Output::Source;
    Ok(())
  }

  /// Lets go of every texture this renderer holds, so an idle one holds no GPU memory. The next picture makes what it needs again.
  pub fn release_textures(&mut self) {
    self.source = None;
    self.work = [None, None];
    self.base = None;
    self.float_work = None;
    self.resized = None;
    self.aux_views.clear();
    self.aux.clear();
    self.output = Output::Source;
  }

  /// Makes the image that effects are applied to a blank one (every pixel transparent black) of `p_width` x `p_height`, so nothing is uploaded:
  /// for a chain that starts from nothing and draws into it. The source is a new texture, which the GPU hands over zeroed.
  pub fn set_blank_source(&mut self, p_width: u32, p_height: u32) -> Result<()> {
    if p_width == 0 || p_height == 0 {
      return Err(anyhow!("image must not be empty"));
    }
    self.ensure_size(p_width, p_height);
    let usage = wgpu::TextureUsages::TEXTURE_BINDING
      | wgpu::TextureUsages::COPY_DST
      | wgpu::TextureUsages::COPY_SRC
      | wgpu::TextureUsages::RENDER_ATTACHMENT;
    self.source = Some((Target::new(&self.ctx, "live::source", p_width, p_height, usage), p_width, p_height));
    self.output = Output::Source;
    Ok(())
  }

  /// Makes the source and working textures `p_width` x `p_height`, keeping them when they already are.
  fn ensure_size(&mut self, p_width: u32, p_height: u32) {
    if self.size() == Some((p_width, p_height)) {
      return;
    }
    let usage = wgpu::TextureUsages::TEXTURE_BINDING
      | wgpu::TextureUsages::COPY_DST
      | wgpu::TextureUsages::COPY_SRC
      | wgpu::TextureUsages::RENDER_ATTACHMENT;
    self.source = Some((Target::new(&self.ctx, "live::source", p_width, p_height, usage), p_width, p_height));
    // Only the first working texture is made now: the second and the copy of the effect's input are made by the render that needs them, and a
    // renderer that runs many pictures of different sizes does not make (and have the GPU clear) textures it never uses.
    let work_usage =
      wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::COPY_SRC;
    self.work = [Some(Target::new(&self.ctx, "live::work_a", p_width, p_height, work_usage)), None];
    self.base = None;
    self.float_work = None;
  }

  /// The source texture at `p_width` x `p_height`, for something other than an upload to draw the image into. The next
  /// [`render`](Self::render) runs the effects over what was drawn.
  pub(crate) fn source_view(&mut self, p_width: u32, p_height: u32) -> wgpu::TextureView {
    self.ensure_size(p_width, p_height);
    self.output = Output::Source;
    self.source.as_ref().expect("just made").0.view.clone()
  }

  /// Says where the image of the next [`render`](Self::render) sits in the photo, for the passes that ask.
  pub(crate) fn set_window(&mut self, p_window: [f32; 8]) {
    self.window = Some(p_window);
  }

  /// Runs the effects over the source image in order. This only submits GPU work and does not wait for it, so it is
  /// cheap to call every frame. Use [`read_pixels`](Self::read_pixels) or [`output_texture`](Self::output_texture)
  /// to get the result.
  pub fn render(&mut self, p_effects: &[Vec<GpuPass>]) -> Result<()> {
    let (width, height) = self.size().ok_or_else(|| anyhow!("set_source must be called before render"))?;
    let window = self.window.take().unwrap_or([0.0, 0.0, 1.0, 1.0, width as f32, height as f32, 0.0, 0.0]);
    let window_buffer = self
      .window_buffer
      .get_or_insert_with(|| {
        self.ctx.device.create_buffer(&wgpu::BufferDescriptor {
          label: Some("live::window"),
          size: 32,
          usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
          mapped_at_creation: false,
        })
      })
      .clone();
    self.ctx.queue.write_buffer(&window_buffer, 0, &window.map(f32::to_ne_bytes).concat());
    // An effect with a pass that needs its input image has that image copied aside before its first pass runs.
    let mut passes: Vec<(&GpuPass, bool)> = Vec::new();
    for effect_passes in p_effects {
      let needs_base = effect_passes.iter().any(|pass| pass.base);
      for (index, pass) in effect_passes.iter().enumerate() {
        passes.push((pass, needs_base && index == 0));
      }
    }

    // Only the last pass can write an image of another size, since the textures the passes before it write are the source's size.
    let resized_to = match passes.iter().position(|(pass, _)| pass.output.is_some()) {
      None => None,
      Some(index) if index + 1 == passes.len() => passes[index].0.output,
      Some(_) => return Err(anyhow!("only the last pass of a chain can write an image of another size")),
    };
    if let Some((output_width, output_height)) = resized_to {
      if output_width == 0 || output_height == 0 {
        return Err(anyhow!("a pass cannot write an empty image"));
      }
      if self.resized.as_ref().is_none_or(|(_, width, height)| (*width, *height) != (output_width, output_height)) {
        let usage =
          wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::COPY_SRC;
        self.resized =
          Some((Target::new(&self.ctx, "live::resized", output_width, output_height, usage), output_width, output_height));
      }
    }

    // A pass that writes `rgba32float` hands its numbers to the pass after it, so a chain cannot end on one, and a pass that wants the
    // effect's input image (`base`, which is 8-bit) cannot come straight after one.
    let floats: Vec<bool> = passes.iter().map(|(pass, _)| writes_float(pass)).collect();
    if floats.last() == Some(&true) {
      return Err(anyhow!("a chain of passes must end with a pass that writes rgba8unorm, not rgba32float"));
    }
    if passes.iter().enumerate().any(|(ordinal, (pass, snapshot))| (*snapshot || pass.base) && ordinal > 0 && floats[ordinal - 1]) {
      return Err(anyhow!("a pass that reads the effect's input image cannot follow a pass that writes rgba32float"));
    }
    if floats.contains(&true) && self.float_work.is_none() {
      let usage = wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING;
      let make = |label: &str| Target::new_in(&self.ctx, label, width, height, usage, wgpu::TextureFormat::Rgba32Float);
      self.float_work = Some([make("live::float_a"), make("live::float_b")]);
    }

    // The textures this chain needs that were not made with the size: the second working texture for a chain of two passes or more, and the copy
    // of the effect's input for a pass that combines the result with it.
    if self.work[0].is_none() {
      let usage = wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::COPY_SRC;
      self.work[0] = Some(Target::new(&self.ctx, "live::work_a", width, height, usage));
    }
    if passes.len() >= 2 && self.work[1].is_none() {
      let usage = wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::COPY_SRC;
      self.work[1] = Some(Target::new(&self.ctx, "live::work_b", width, height, usage));
    }
    if passes.iter().any(|(pass, snapshot)| pass.base || *snapshot) && self.base.is_none() {
      let usage = wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST;
      self.base = Some(Target::new(&self.ctx, "live::base", width, height, usage));
    }

    for (ordinal, (pass, _)) in passes.iter().enumerate() {
      self.ensure_pipeline(pass);
      self.write_uniforms(ordinal, pass);
      self.write_aux(ordinal, pass);
    }

    let float_work = &self.float_work;
    let resized = &self.resized;
    let (Some((source, _, _)), Some(work_first)) = (&self.source, &self.work[0]) else {
      return Err(anyhow!("set_source must be called before render"));
    };
    let work = |index: usize| -> &Target {
      if index == 0 { work_first } else { self.work[1].as_ref().expect("made for the chain") }
    };
    let base = self.base.as_ref();
    let mut encoder = self.ctx.device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
      label: Some("live::enc"),
    });
    for (ordinal, (pass, snapshot)) in passes.iter().enumerate() {
      let pipeline = self.pipeline(&PipelineKey::of(pass))?;
      let previous = (ordinal + 1) % 2;
      let (input_texture, input) = if ordinal == 0 {
        (&source.texture, &source.view)
      } else if floats[ordinal - 1] {
        let held = &float_work.as_ref().expect("made for the chain")[previous];
        (&held.texture, &held.view)
      } else {
        (&work(previous).texture, &work(previous).view)
      };
      let last_resizes = resized_to.is_some() && ordinal + 1 == passes.len();
      let output = if last_resizes {
        &resized.as_ref().expect("made for the chain").0.view
      } else if floats[ordinal] {
        &float_work.as_ref().expect("made for the chain")[ordinal % 2].view
      } else {
        &work(ordinal % 2).view
      };

      if *snapshot {
        encoder.copy_texture_to_texture(
          wgpu::TexelCopyTextureInfo {
            texture: input_texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
          },
          wgpu::TexelCopyTextureInfo {
            texture: &base.expect("made for the chain").texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
          },
          wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
          },
        );
      }

      let mut entries = vec![
        wgpu::BindGroupEntry {
          binding: 0,
          resource: wgpu::BindingResource::TextureView(input),
        },
        wgpu::BindGroupEntry {
          binding: 1,
          resource: wgpu::BindingResource::TextureView(output),
        },
      ];
      if !pass.uniforms.is_empty()
        && let Some(slot) = &self.uniforms[ordinal]
      {
        entries.push(wgpu::BindGroupEntry {
          binding: 2,
          resource: slot.buffer.as_entire_binding(),
        });
      }
      if pass.aux.is_some()
        && let Some(slot) = &self.aux[ordinal]
      {
        entries.push(wgpu::BindGroupEntry {
          binding: 3,
          resource: wgpu::BindingResource::TextureView(&slot.target.view),
        });
      } else if pass.aux_texture.is_some()
        && let Some(Some(view)) = self.aux_views.get(ordinal)
      {
        entries.push(wgpu::BindGroupEntry {
          binding: 3,
          resource: wgpu::BindingResource::TextureView(view),
        });
      }
      if pass.base {
        entries.push(wgpu::BindGroupEntry {
          binding: 4,
          resource: wgpu::BindingResource::TextureView(&base.expect("made for the chain").view),
        });
      }
      if pass.window {
        entries.push(wgpu::BindGroupEntry {
          binding: 5,
          resource: window_buffer.as_entire_binding(),
        });
      }
      let bind_group = self.ctx.device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("live::bg"),
        layout: &pipeline.layout,
        entries: &entries,
      });

      let mut compute = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
        label: Some("live::pass"),
        ..Default::default()
      });
      compute.set_pipeline(&pipeline.pipeline);
      compute.set_bind_group(0, &bind_group, &[]);
      let (dispatch_width, dispatch_height) = if last_resizes { resized_to.unwrap_or((width, height)) } else { (width, height) };
      compute.dispatch_workgroups(dispatch_width.div_ceil(WORKGROUP_SIZE), dispatch_height.div_ceil(WORKGROUP_SIZE), 1);
    }
    self.ctx.submit(encoder.finish());
    // The views were for this frame: kept, an idle renderer would hold on to every picture of the last chain it ran.
    self.aux_views.clear();

    self.output = if resized_to.is_some() {
      Output::Resized
    } else if passes.is_empty() {
      Output::Source
    } else {
      Output::Work((passes.len() - 1) % 2)
    };
    Ok(())
  }

  /// The texture holding the last rendered frame, for presenting or copying on the GPU.
  pub fn output_texture(&self) -> Option<&wgpu::Texture> {
    match (self.output, &self.source) {
      (Output::Resized, _) => self.resized.as_ref().map(|(target, _, _)| &target.texture),
      (Output::Source, Some((source, _, _))) => Some(&source.texture),
      (Output::Work(index), _) => self.work[index].as_ref().map(|target| &target.texture),
      _ => None,
    }
  }

  /// Hands over the texture that holds the last rendered frame, to keep: it is no longer this renderer's, which makes a texture of its own again for
  /// the next picture. Unlike [`snapshot_texture`](Self::snapshot_texture) nothing is copied.
  fn take_output_texture(&mut self) -> Result<wgpu::Texture> {
    let taken = match self.output {
      Output::Resized => self.resized.take().map(|(target, _, _)| target.texture),
      // Without a source nothing is sized, so the next picture makes all of the textures again.
      Output::Source => self.source.take().map(|(target, _, _)| target.texture),
      Output::Work(index) => self.work[index].take().map(|target| target.texture),
    };
    taken.ok_or_else(|| anyhow!("nothing has been rendered"))
  }

  /// Copies the completed output into its own texture, without reading it back to the CPU.
  ///
  /// Unlike [`output_texture`](Self::output_texture), this picture is not overwritten when the source or the working
  /// textures are reused for the next render. Use it when a consumer may keep displaying an earlier frame.
  pub fn snapshot_texture(&self) -> Result<wgpu::Texture> {
    let source = self.output_texture().ok_or_else(|| anyhow!("nothing has been rendered"))?;
    let (width, height) = (source.width(), source.height());
    let snapshot = Target::new(
      &self.ctx,
      "live::snapshot",
      width,
      height,
      wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST | wgpu::TextureUsages::COPY_SRC,
    );
    let mut encoder = self.ctx.device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
      label: Some("live::snapshot"),
    });
    encoder.copy_texture_to_texture(
      source.as_image_copy(),
      snapshot.texture.as_image_copy(),
      wgpu::Extent3d {
        width,
        height,
        depth_or_array_layers: 1,
      },
    );
    self.ctx.submit(encoder.finish());
    Ok(snapshot.texture)
  }

  /// Waits for the last [`render`](Self::render) and copies the result back as `width * height` RGBA pixels.
  pub fn read_pixels(&mut self) -> Result<Vec<u8>> {
    loop {
      if self.request_frame()?.is_some() {
        break;
      }
      self.wait_frame()?;
    }
    let frame = self.wait_frame()?.ok_or_else(|| anyhow!("readback produced no frame"))?;
    Ok(frame.pixels)
  }

  /// Starts copying the last [`render`](Self::render) back to the CPU without waiting for it, and returns the frame's
  /// id. Returns `None` when every staging buffer is still in flight; try again after a later
  /// [`poll_frame`](Self::poll_frame).
  pub fn request_frame(&mut self) -> Result<Option<u64>> {
    let (width, height) = self.output_size().ok_or_else(|| anyhow!("set_source must be called before request_frame"))?;
    let texture = self.output_texture().cloned().ok_or_else(|| anyhow!("nothing has been rendered"))?;
    let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT as usize;
    let padded = (4 * width as usize).div_ceil(align) * align;

    if self.readback.as_ref().is_none_or(|readback| readback.width != width || readback.height != height) {
      if self.readback.is_some() {
        self.ctx.wait()?;
      }
      let slots = (0..self.readback_slots)
        .map(|_| ReadbackSlot {
          buffer: self.ctx.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("live::readback"),
            size: (padded * height as usize) as u64,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
          }),
          pending: None,
        })
        .collect();
      self.readback = Some(Readback {
        width,
        height,
        padded_row: padded,
        slots,
      });
    }
    let Some(readback) = self.readback.as_mut() else { return Ok(None) };
    let Some(slot) = readback.slots.iter_mut().find(|slot| slot.pending.is_none()) else {
      return Ok(None);
    };

    let mut encoder = self.ctx.device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
      label: Some("live::readback"),
    });
    encoder.copy_texture_to_buffer(
      wgpu::TexelCopyTextureInfo {
        texture: &texture,
        mip_level: 0,
        origin: wgpu::Origin3d::ZERO,
        aspect: wgpu::TextureAspect::All,
      },
      wgpu::TexelCopyBufferInfo {
        buffer: &slot.buffer,
        layout: wgpu::TexelCopyBufferLayout {
          offset: 0,
          bytes_per_row: Some(readback.padded_row as u32),
          rows_per_image: Some(height),
        },
      },
      wgpu::Extent3d {
        width,
        height,
        depth_or_array_layers: 1,
      },
    );
    self.ctx.submit(encoder.finish());

    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    slot.buffer.slice(..).map_async(wgpu::MapMode::Read, move |result| {
      let _ = sender.send(result);
    });
    let id = self.next_frame;
    self.next_frame += 1;
    slot.pending = Some(PendingFrame {
      id,
      receiver,
      done: None,
      stale: false,
    });
    Ok(Some(id))
  }

  /// Returns the newest frame that has finished copying back, without waiting. Older finished frames are discarded
  /// and frames still in flight that are older than the returned one are dropped when they complete, so a caller
  /// that cannot keep up always sees the most recent state rather than a backlog. Returns `None` when nothing new
  /// has finished.
  pub fn poll_frame(&mut self) -> Result<Option<Frame>> {
    {
      let _guard = self.ctx.gate();
      self.ctx.device.poll(wgpu::PollType::Poll)?;
    }
    self.take_newest_frame()
  }

  /// Like [`poll_frame`](Self::poll_frame), but first waits for all requested frames to finish.
  pub fn wait_frame(&mut self) -> Result<Option<Frame>> {
    self.ctx.wait()?;
    self.take_newest_frame()
  }

  fn take_newest_frame(&mut self) -> Result<Option<Frame>> {
    let Some(readback) = self.readback.as_mut() else { return Ok(None) };

    for slot in readback.slots.iter_mut() {
      if let Some(pending) = slot.pending.as_mut()
        && pending.done.is_none()
        && let Ok(result) = pending.receiver.try_recv()
      {
        pending.done = Some(result);
      }
    }

    // Free failed and stale slots, and keep only the newest finished frame.
    let mut newest: Option<usize> = None;
    let mut failure = None;
    for index in 0..readback.slots.len() {
      let Some(pending) = readback.slots[index].pending.as_ref() else { continue };
      let (id, stale) = (pending.id, pending.stale);
      match &pending.done {
        None => {}
        Some(Err(error)) => {
          failure = Some(anyhow!("readback failed: {error}"));
          readback.slots[index].pending = None;
        }
        Some(Ok(())) if stale => {
          readback.slots[index].buffer.unmap();
          readback.slots[index].pending = None;
        }
        Some(Ok(())) => match newest {
          Some(best) if readback.slots[best].pending.as_ref().is_some_and(|best_pending| best_pending.id > id) => {
            readback.slots[index].buffer.unmap();
            readback.slots[index].pending = None;
          }
          Some(best) => {
            readback.slots[best].buffer.unmap();
            readback.slots[best].pending = None;
            newest = Some(index);
          }
          None => newest = Some(index),
        },
      }
    }
    if let Some(error) = failure {
      return Err(error);
    }
    let Some(index) = newest else { return Ok(None) };
    let id = readback.slots[index].pending.as_ref().map_or(0, |pending| pending.id);

    for slot in readback.slots.iter_mut() {
      if let Some(pending) = slot.pending.as_mut()
        && pending.done.is_none()
        && pending.id < id
      {
        pending.stale = true;
      }
    }

    let (width, height, padded) = (readback.width, readback.height, readback.padded_row);
    let slot = &mut readback.slots[index];
    let unpadded = 4 * width as usize;
    let data = slot.buffer.slice(..).get_mapped_range()?;
    let mut pixels = vec![0u8; unpadded * height as usize];
    for (row, out) in pixels.chunks_exact_mut(unpadded).enumerate() {
      out.copy_from_slice(&data[row * padded..row * padded + unpadded]);
    }
    drop(data);
    slot.buffer.unmap();
    slot.pending = None;
    Ok(Some(Frame {
      id,
      width,
      height,
      pixels,
    }))
  }

  /// Uploads `p_rgba`, runs the effects, and keeps the result on the GPU as a picture of its own (see [`GpuTexture`]), which a pass of
  /// another run can read, with nothing copied back to the CPU. The picture is handed over, so this renderer can be used again at once.
  pub fn process_resident(
    &mut self, p_effects: &[Vec<GpuPass>], p_width: u32, p_height: u32, p_rgba: Option<&[u8]>,
  ) -> Result<crate::GpuTexture> {
    // `None` starts from a blank image, which is cleared on the GPU instead of being uploaded.
    match p_rgba {
      Some(rgba) => self.set_source(p_width, p_height, rgba)?,
      None => self.set_blank_source(p_width, p_height)?,
    }
    self.render(p_effects)?;
    // The result is handed over as it is, not copied: this renderer makes the texture again if it is used for another picture.
    let texture = self.take_output_texture()?;
    Ok(crate::GpuTexture::new(texture.width(), texture.height(), texture))
  }

  /// Uploads `p_rgba`, runs the effects and reads the result back. This is the one-shot equivalent of
  /// [`set_source`](Self::set_source), [`render`](Self::render) and [`read_pixels`](Self::read_pixels), and still
  /// benefits from cached pipelines.
  pub fn process(&mut self, p_effects: &[Vec<GpuPass>], p_width: u32, p_height: u32, p_rgba: &[u8]) -> Result<Vec<u8>> {
    self.set_source(p_width, p_height, p_rgba)?;
    self.render(p_effects)?;
    self.read_pixels()
  }

  fn ensure_pipeline(&mut self, p_pass: &GpuPass) {
    let key = PipelineKey::of(p_pass);
    if self.pipeline(&key).is_ok() {
      return;
    }

    let mut entries = vec![
      wgpu::BindGroupLayoutEntry {
        binding: 0,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Texture {
          sample_type: wgpu::TextureSampleType::Float { filterable: false },
          view_dimension: wgpu::TextureViewDimension::D2,
          multisampled: false,
        },
        count: None,
      },
      wgpu::BindGroupLayoutEntry {
        binding: 1,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::StorageTexture {
          access: wgpu::StorageTextureAccess::WriteOnly,
          format: if key.float_out { wgpu::TextureFormat::Rgba32Float } else { FORMAT },
          view_dimension: wgpu::TextureViewDimension::D2,
        },
        count: None,
      },
    ];
    if key.uniforms {
      entries.push(wgpu::BindGroupLayoutEntry {
        binding: 2,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Buffer {
          ty: wgpu::BufferBindingType::Uniform,
          has_dynamic_offset: false,
          min_binding_size: None,
        },
        count: None,
      });
    }
    if key.aux {
      entries.push(wgpu::BindGroupLayoutEntry {
        binding: 3,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Texture {
          sample_type: wgpu::TextureSampleType::Float { filterable: false },
          view_dimension: wgpu::TextureViewDimension::D2,
          multisampled: false,
        },
        count: None,
      });
    }

    if key.base {
      entries.push(wgpu::BindGroupLayoutEntry {
        binding: 4,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Texture {
          sample_type: wgpu::TextureSampleType::Float { filterable: false },
          view_dimension: wgpu::TextureViewDimension::D2,
          multisampled: false,
        },
        count: None,
      });
    }

    if key.window {
      entries.push(wgpu::BindGroupLayoutEntry {
        binding: 5,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Buffer {
          ty: wgpu::BufferBindingType::Uniform,
          has_dynamic_offset: false,
          min_binding_size: None,
        },
        count: None,
      });
    }

    let layout = self.ctx.device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
      label: Some("live::bgl"),
      entries: &entries,
    });
    let pipeline_layout = self.ctx.device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
      label: Some("live::pl"),
      bind_group_layouts: &[Some(&layout)],
      immediate_size: 0,
    });
    let compile_started = std::time::Instant::now();
    let module = self.ctx.compile_wgsl(p_pass.shader, Some("live::shader"));
    let pipeline = self.ctx.device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
      label: Some("live::pipeline"),
      layout: Some(&pipeline_layout),
      module: &module,
      entry_point: Some("main"),
      cache: self.ctx.driver_cache(),
      compilation_options: wgpu::PipelineCompilationOptions::default(),
    });
    crate::trace(|| format!("[gpu] compiled a shader ({} bytes of source) for the first time in {:.1} ms", p_pass.shader.len(), compile_started.elapsed().as_secs_f64() * 1000.0));
    // The guard is dropped before the file is written.
    if let Ok(mut pipelines) = self.ctx.pipelines.lock() {
      pipelines.insert(key, Pipeline { pipeline, layout });
    }
    self.ctx.save_pipeline_cache();
  }

  /// The compiled pipeline for `p_key`, shared by every renderer on this context.
  fn pipeline(&self, p_key: &PipelineKey) -> Result<Pipeline> {
    let pipelines = self.ctx.pipelines.lock().map_err(|_| anyhow!("GPU pipeline cache lock poisoned"))?;
    pipelines.get(p_key).cloned().ok_or_else(|| anyhow!("pipeline was not compiled"))
  }

  /// Writes the pass's uniform bytes into the buffer reserved for this position in the frame, growing it if needed.
  fn write_uniforms(&mut self, p_ordinal: usize, p_pass: &GpuPass) {
    if p_pass.uniforms.is_empty() {
      return;
    }
    if self.uniforms.len() <= p_ordinal {
      self.uniforms.resize_with(p_ordinal + 1, || None);
    }
    let size = p_pass.uniforms.len().div_ceil(UNIFORM_ALIGN) * UNIFORM_ALIGN;
    if self.uniforms[p_ordinal].as_ref().is_none_or(|slot| slot.size < size) {
      let buffer = self.ctx.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("live::uniform"),
        size: size as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
      });
      self.uniforms[p_ordinal] = Some(UniformSlot { buffer, size });
    }

    if let Some(slot) = &self.uniforms[p_ordinal] {
      let mut bytes = p_pass.uniforms.clone();
      bytes.resize(slot.size, 0);
      self.ctx.queue.write_buffer(&slot.buffer, 0, &bytes);
    }
  }

  /// Keeps the pass's auxiliary texture in the slot for this position in the frame, only re-uploading when its
  /// contents changed.
  fn write_aux(&mut self, p_ordinal: usize, p_pass: &GpuPass) {
    if self.aux.len() <= p_ordinal {
      self.aux.resize_with(p_ordinal + 1, || None);
    }
    if self.aux_views.len() <= p_ordinal {
      self.aux_views.resize_with(p_ordinal + 1, || None);
    }
    // A picture that is already on the GPU is read where it is: all this keeps is a view of it for this frame.
    self.aux_views[p_ordinal] = p_pass
      .aux_texture
      .as_ref()
      .and_then(|picture| picture.handle::<wgpu::Texture>())
      .map(|texture| texture.create_view(&wgpu::TextureViewDescriptor::default()));
    let Some(aux) = &p_pass.aux else {
      return;
    };

    let reusable =
      self.aux[p_ordinal].as_ref().is_some_and(|slot| slot.width == aux.width && slot.height == aux.height);
    if !reusable {
      let usage = wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST;
      self.aux[p_ordinal] = Some(AuxSlot {
        target: Target::new(&self.ctx, "live::aux", aux.width, aux.height, usage),
        width: aux.width,
        height: aux.height,
        rgba: std::sync::Arc::from(Vec::new()),
      });
    }
    if let Some(slot) = &mut self.aux[p_ordinal]
      && slot.rgba != aux.rgba
    {
      slot.target.write(&self.ctx, aux.width, aux.height, &aux.rgba);
      slot.rgba = aux.rgba.clone();
    }
  }
}

impl GpuSession for LiveRenderer {
  fn set_source(&mut self, p_width: u32, p_height: u32, p_rgba: &[u8]) -> std::result::Result<(), String> {
    LiveRenderer::set_source(self, p_width, p_height, p_rgba).map_err(|e| e.to_string())
  }

  fn render(&mut self, p_effects: &[Vec<GpuPass>]) -> std::result::Result<(), String> {
    LiveRenderer::render(self, p_effects).map_err(|e| e.to_string())
  }

  fn read_pixels(&mut self) -> std::result::Result<Vec<u8>, String> {
    LiveRenderer::read_pixels(self).map_err(|e| e.to_string())
  }

  fn output_size(&self) -> Option<(u32, u32)> {
    LiveRenderer::output_size(self)
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  /// Writes the red channel times 1000 (far past what 8 bits hold) as `rgba32float`.
  const SCALE_UP: &str = "
    @group(0) @binding(0) var input_tex: texture_2d<f32>;
    @group(0) @binding(1) var output_tex: texture_storage_2d<rgba32float, write>;
    @compute @workgroup_size(8, 8)
    fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
      let dims = vec2<i32>(textureDimensions(input_tex));
      let pos = vec2<i32>(gid.xy);
      if (pos.x >= dims.x || pos.y >= dims.y) { return; }
      textureStore(output_tex, pos, vec4<f32>(textureLoad(input_tex, pos, 0).r * 1000.0 + 0.25, 0.0, 0.0, 1.0));
    }";

  /// Reads those numbers back and writes them divided by 1000 as an ordinary 8-bit pixel.
  const SCALE_DOWN: &str = "
    @group(0) @binding(0) var input_tex: texture_2d<f32>;
    @group(0) @binding(1) var output_tex: texture_storage_2d<rgba8unorm, write>;
    @compute @workgroup_size(8, 8)
    fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
      let dims = vec2<i32>(textureDimensions(input_tex));
      let pos = vec2<i32>(gid.xy);
      if (pos.x >= dims.x || pos.y >= dims.y) { return; }
      let value = (textureLoad(input_tex, pos, 0).r - 0.25) / 1000.0;
      textureStore(output_tex, pos, vec4<f32>(value, value, value, 1.0));
    }";

  fn ramp(p_width: u32, p_height: u32) -> Vec<u8> {
    (0..p_width * p_height).flat_map(|i| [(i * 7 % 256) as u8, 0, 0, 255]).collect()
  }

  #[test]
  fn a_pass_that_writes_rgba32float_hands_numbers_8_bits_cannot_hold_to_the_next_pass() -> Result<()> {
    let mut renderer = LiveRenderer::new(GpuContext::new_default_blocking()?);
    let (width, height) = (19u32, 11u32);
    let pixels = ramp(width, height);
    let chain = vec![vec![GpuPass::new(SCALE_UP, Vec::new()), GpuPass::new(SCALE_DOWN, Vec::new())]];
    let out = renderer.process(&chain, width, height, &pixels)?;
    for (index, (got, put)) in out.chunks_exact(4).zip(pixels.chunks_exact(4)).enumerate() {
      assert!(got[0].abs_diff(put[0]) <= 1, "pixel {index}: {} came back as {}", put[0], got[0]);
    }
    Ok(())
  }

  #[test]
  fn going_from_shader_a_to_b_and_back_to_a_compiles_each_shader_once() -> Result<()> {
    let mut renderer = LiveRenderer::new(GpuContext::new_default_blocking()?);
    let pixels = ramp(8, 8);
    let a = vec![vec![GpuPass::new(NEAREST_COPY_A, Vec::new())]];
    let b = vec![vec![GpuPass::new(NEAREST_COPY_B, Vec::new())]];
    let first = renderer.process(&a, 8, 8, &pixels)?;
    renderer.process(&b, 8, 8, &pixels)?;
    assert_eq!(renderer.cached_pipelines(), 2);
    let again = renderer.process(&a, 8, 8, &pixels)?;
    assert_eq!(renderer.cached_pipelines(), 2, "shader A was compiled again");
    assert_eq!(first, again);
    Ok(())
  }

  #[test]
  fn making_a_second_stroke_canvas_does_not_build_its_pipeline_again() -> Result<()> {
    let ctx = GpuContext::new_default_blocking()?;
    let _first = crate::strokes::StrokeCanvas::new(&ctx, 16, 16);
    assert_eq!(ctx.render_pipelines.lock().unwrap().len(), 1);
    let _second = crate::strokes::StrokeCanvas::new(&ctx, 32, 32);
    assert_eq!(ctx.render_pipelines.lock().unwrap().len(), 1);
    Ok(())
  }

  #[test]
  fn the_pipeline_cache_file_is_written_where_the_backend_can_save_one() -> Result<()> {
    let ctx = GpuContext::new_default_blocking()?;
    let path = std::env::temp_dir().join(format!("gpu-passes-cache-{}.bin", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let in_use = ctx.use_pipeline_cache_file(&path);
    let mut renderer = LiveRenderer::new(ctx);
    renderer.process(&[vec![GpuPass::new(NEAREST_COPY_A, Vec::new())]], 8, 8, &ramp(8, 8))?;
    if in_use {
      assert!(path.exists(), "the backend supports a cache but no file was written");
    } else {
      assert!(!path.exists());
    }
    let _ = std::fs::remove_file(&path);
    Ok(())
  }

  /// Two different shaders that copy their input, so they are two cache entries.
  const NEAREST_COPY_A: &str = "
    @group(0) @binding(0) var input_tex: texture_2d<f32>;
    @group(0) @binding(1) var output_tex: texture_storage_2d<rgba8unorm, write>;
    @compute @workgroup_size(8, 8)
    fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
      let size = vec2<i32>(textureDimensions(output_tex));
      let pos = vec2<i32>(gid.xy);
      if (pos.x >= size.x || pos.y >= size.y) { return; }
      textureStore(output_tex, pos, textureLoad(input_tex, pos, 0));
    }";
  const NEAREST_COPY_B: &str = "
    @group(0) @binding(0) var input_tex: texture_2d<f32>;
    @group(0) @binding(1) var output_tex: texture_storage_2d<rgba8unorm, write>;
    @compute @workgroup_size(8, 8)
    fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
      let size = vec2<i32>(textureDimensions(output_tex));
      let pos = vec2<i32>(gid.xy);
      if (pos.x >= size.x || pos.y >= size.y) { return; }
      textureStore(output_tex, pos, 1.0 - textureLoad(input_tex, pos, 0));
    }";

  #[test]
  fn a_chain_cannot_end_on_a_pass_that_writes_rgba32float() -> Result<()> {
    let mut renderer = LiveRenderer::new(GpuContext::new_default_blocking()?);
    let result = renderer.process(&[vec![GpuPass::new(SCALE_UP, Vec::new())]], 8, 8, &ramp(8, 8));
    assert!(result.is_err());
    Ok(())
  }

  /// Writes each pixel of a larger image from the nearest pixel of the one it reads.
  const NEAREST: &str = "
    @group(0) @binding(0) var input_tex: texture_2d<f32>;
    @group(0) @binding(1) var output_tex: texture_storage_2d<rgba8unorm, write>;
    @compute @workgroup_size(8, 8)
    fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
      let source = vec2<i32>(textureDimensions(input_tex));
      let size = vec2<i32>(textureDimensions(output_tex));
      let pos = vec2<i32>(gid.xy);
      if (pos.x >= size.x || pos.y >= size.y) { return; }
      let taken = min(pos * source / size, source - vec2<i32>(1));
      textureStore(output_tex, pos, textureLoad(input_tex, taken, 0));
    }";

  #[test]
  fn a_last_pass_with_an_output_size_makes_an_image_of_that_size() -> Result<()> {
    let mut renderer = LiveRenderer::new(GpuContext::new_default_blocking()?);
    let pixels = ramp(3, 2);
    renderer.set_source(3, 2, &pixels)?;
    assert_eq!(renderer.output_size(), Some((3, 2)));
    renderer.render(&[vec![GpuPass::new(NEAREST, Vec::new()).with_output(6, 4)]])?;
    assert_eq!(renderer.output_size(), Some((6, 4)), "the size of what was made, not of the source");
    assert_eq!(renderer.size(), Some((3, 2)), "the source is still its own size");
    let out = renderer.read_pixels()?;
    assert_eq!(out.len(), 6 * 4 * 4);
    // Every pixel of the 6 x 4 image is the pixel of the 3 x 2 one it covers.
    for y in 0..4usize {
      for x in 0..6usize {
        let from = (y / 2 * 3 + x / 2) * 4;
        assert_eq!(out[(y * 6 + x) * 4..(y * 6 + x) * 4 + 4], pixels[from..from + 4], "pixel {x},{y}");
      }
    }
    // Rendering again without an output size goes back to the source's size.
    renderer.render(&[])?;
    assert_eq!(renderer.output_size(), Some((3, 2)));
    assert_eq!(renderer.read_pixels()?, pixels);
    Ok(())
  }

  #[test]
  fn only_the_last_pass_can_write_an_image_of_another_size() -> Result<()> {
    let mut renderer = LiveRenderer::new(GpuContext::new_default_blocking()?);
    let resize = GpuPass::new(NEAREST, Vec::new()).with_output(6, 4);
    let copy = GpuPass::new(NEAREST, Vec::new());
    assert!(renderer.process(&[vec![resize.clone(), copy.clone()]], 3, 2, &ramp(3, 2)).is_err());
    assert!(renderer.process(&[vec![copy.clone(), resize]], 3, 2, &ramp(3, 2)).is_ok());
    assert!(renderer.process(&[vec![GpuPass::new(NEAREST, Vec::new()).with_output(0, 4)]], 3, 2, &ramp(3, 2)).is_err());
    Ok(())
  }

  #[test]
  fn float_passes_do_not_change_a_chain_that_has_none() -> Result<()> {
    let mut renderer = LiveRenderer::new(GpuContext::new_default_blocking()?);
    let pixels = ramp(8, 8);
    // The same shader as a plain 8-bit pass: the chain is exactly what it was before float passes existed.
    let copy = "
      @group(0) @binding(0) var input_tex: texture_2d<f32>;
      @group(0) @binding(1) var output_tex: texture_storage_2d<rgba8unorm, write>;
      @compute @workgroup_size(8, 8)
      fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
        let pos = vec2<i32>(gid.xy);
        textureStore(output_tex, pos, textureLoad(input_tex, pos, 0));
      }";
    assert_eq!(renderer.process(&[vec![GpuPass::new(copy, Vec::new())]], 8, 8, &pixels)?, pixels);
    assert!(renderer.float_work.is_none());
    Ok(())
  }
}
