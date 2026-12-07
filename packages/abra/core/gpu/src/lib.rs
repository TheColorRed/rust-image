//! Plugs the standalone `gpu-passes` runtime into abra.
//!
//! `gpu-passes` runs compute shader passes over pixels and knows nothing about abra. This crate is the adapter: it
//! creates the shared GPU context, follows the `gpu.enabled` setting, and registers itself as `core`'s GPU provider so
//! `apply_in_area` can use the GPU. The runtime types are re-exported for the crates that render or present live
//! previews.
#![deny(missing_docs)]

pub use gpu_passes::{
  Frame, GpuContext, LiveRenderer, PresentOptions, Presenter, Regions, TileOptions, TiledRenderer, Window, context, present, renderer, tiles,
};

use abra_core::image::gpu::{
  GpuPass, GpuProcessor, GpuProvider, GpuSession, GpuTexture, ResidentProvider, register_gpu_provider, register_resident_provider, register_warmup,
};
use abra_core::transform::{ResizeTarget, transform};
use abra_core::Size;
use std::sync::{Mutex, OnceLock};

/// Register this crate as `core`'s GPU provider.
///
/// When GPU is enabled in settings, the GPU context is created on a background thread so that
/// startup cost (~200ms) overlaps with other work, and the shaders that were registered with
/// `register_warmup` are compiled there. A GPU operation that runs before it is ready
/// waits for it to finish.
pub fn register() {
  register_gpu_provider(GpuProvider {
    wait_until_ready: || context().is_some(),
    process,
    new_session,
  });
  register_resident_provider(ResidentProvider { run: process_resident, upload: upload_picture });
  // Resizing and rotating compile big shaders, which cost the first photo to be scaled or turned about half a second. Warming them up
  // compiles them now, while the app starts. Other crates add theirs with `register_warmup`. A warm-up also starts the GPU context.
  register_warmup(|| transform().with_size(ResizeTarget::Exact(Size::new(1, 1))).passes(2, 2));
  register_warmup(|| transform().with_rotation(45.0).passes(2, 2));
}

/// The shared GPU context, created once (waiting for it if it is still starting). `None` when no adapter is available.
pub fn context() -> Option<&'static GpuContext> {
  static CONTEXT: OnceLock<Option<GpuContext>> = OnceLock::new();
  CONTEXT
    .get_or_init(|| {
      let context = GpuContext::new_default_blocking().ok()?;
      if let Some(path) = PIPELINE_CACHE_FILE.get() {
        context.use_pipeline_cache_file(path);
      }
      Some(context)
    })
    .as_ref()
}

static PIPELINE_CACHE_FILE: OnceLock<std::path::PathBuf> = OnceLock::new();

/// Keeps compiled shaders in the file at `p_path` so the next run of the app does not compile them again (see
/// `GpuContext::use_pipeline_cache_file`). The app picks the place; abra never chooses where files go. It only has an effect when
/// called before the first use of [`context`], and the first call wins.
pub fn set_pipeline_cache_file(p_path: impl Into<std::path::PathBuf>) {
  let _ = PIPELINE_CACHE_FILE.set(p_path.into());
}

/// Most idle renderers kept for one-shot calls. Each holds textures the size of the last image it processed.
const MAX_IDLE_RENDERERS: usize = 4;

/// Idle renderers behind [`process`]. Compiled pipelines are shared through the context, so a renderer only holds
/// textures, and one-shot calls on different threads do not wait for each other.
fn idle_renderers() -> &'static Mutex<Vec<LiveRenderer>> {
  static IDLE: OnceLock<Mutex<Vec<LiveRenderer>>> = OnceLock::new();
  IDLE.get_or_init(|| Mutex::new(Vec::new()))
}

/// Takes the idle renderer whose textures already fit `p_width` x `p_height`, else any idle one, else a new one.
fn take_renderer(p_ctx: &GpuContext, p_width: u32, p_height: u32) -> LiveRenderer {
  let mut idle = idle_renderers().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  let index = idle.iter().position(|renderer| renderer.size() == Some((p_width, p_height)));
  match index {
    Some(index) => idle.swap_remove(index),
    None => idle.pop().unwrap_or_else(|| LiveRenderer::new(p_ctx.clone())),
  }
}

fn process(p_effects: &[Vec<GpuPass>], p_width: u32, p_height: u32, p_pixels: &[u8]) -> Result<Vec<u8>, String> {
  let ctx = context().ok_or("no GPU adapter available")?;
  let mut renderer = take_renderer(ctx, p_width, p_height);
  let result = renderer.process(p_effects, p_width, p_height, p_pixels).map_err(|e| e.to_string());
  renderer.release_textures();
  let mut idle = idle_renderers().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  if idle.len() < MAX_IDLE_RENDERERS {
    idle.push(renderer);
  }
  result
}

/// [`process`] that keeps the result on the GPU as a picture instead of reading it back.
fn process_resident(p_effects: &[Vec<GpuPass>], p_width: u32, p_height: u32, p_pixels: Option<&[u8]>) -> Result<GpuTexture, String> {
  let ctx = context().ok_or("no GPU adapter available")?;
  let mut renderer = take_renderer(ctx, p_width, p_height);
  let result = renderer.process_resident(p_effects, p_width, p_height, p_pixels).map_err(|e| e.to_string());
  renderer.release_textures();
  let mut idle = idle_renderers().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  if idle.len() < MAX_IDLE_RENDERERS {
    idle.push(renderer);
  }
  result
}

/// Puts pixels on the GPU as a picture of their own.
fn upload_picture(p_width: u32, p_height: u32, p_pixels: &[u8]) -> Result<GpuTexture, String> {
  let ctx = context().ok_or("no GPU adapter available")?;
  gpu_passes::renderer::upload_picture(ctx, p_width, p_height, p_pixels).map_err(|e| e.to_string())
}

fn new_session() -> Result<Box<dyn GpuSession>, String> {
  let ctx = context().ok_or("no GPU adapter available")?;
  Ok(Box::new(LiveRenderer::new(ctx.clone())))
}

#[cfg(test)]
mod tests {
  use super::*;
  use abra_core::image::gpu::{GpuEffect, GpuOp};

  #[test]
  fn process_brightness_through_shared_renderer() -> anyhow::Result<()> {
    // 2x2 image: white, middle gray, red, green
    let pixels: Vec<u8> = vec![255, 255, 255, 255, 128, 128, 128, 255, 255, 0, 0, 255, 0, 255, 0, 255];
    let op = GpuOp::new(include_str!("../../adjustments/src/levels/brightness.wgsl"), 0.5f32.to_le_bytes());
    let result = process(&[op.passes(2, 2)], 2, 2, &pixels).map_err(anyhow::Error::msg)?;
    assert_eq!(result.len(), pixels.len());
    // 128 * 0.5 = 64, and alpha is untouched.
    assert!(result[4].abs_diff(64) <= 1);
    assert_eq!(result[7], 255);
    Ok(())
  }

  #[test]
  fn concurrent_one_shot_calls_do_not_share_state() -> anyhow::Result<()> {
    let op = GpuOp::new(include_str!("../../adjustments/src/levels/brightness.wgsl"), 0.5f32.to_le_bytes());
    let small: Vec<u8> = [200, 200, 200, 255].repeat(4 * 4);
    let large: Vec<u8> = [100, 100, 100, 255].repeat(9 * 5);
    std::thread::scope(|scope| {
      let handles: Vec<_> = (0..8)
        .map(|i| {
          let (width, height, pixels, expected) = if i % 2 == 0 { (4, 4, &small, 100) } else { (9, 5, &large, 50) };
          let op = &op;
          scope.spawn(move || {
            let out = process(&[op.passes(width, height)], width, height, pixels).unwrap();
            assert_eq!(out.len(), pixels.len());
            assert!(out[0].abs_diff(expected) <= 1);
          })
        })
        .collect();
      for handle in handles {
        handle.join().unwrap();
      }
    });
    Ok(())
  }
}
