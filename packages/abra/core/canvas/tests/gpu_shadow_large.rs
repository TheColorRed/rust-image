//! A wide shadow is made on a smaller picture on the GPU (blurred small, scaled back up as it is laid in), and gives the shadow the CPU makes
//! at full size, to within what a soft shadow shows. This file has one test because it switches the GPU off to make the CPU's picture, and the
//! switch is for the whole program.

use abra_core::image::gpu::{Hardware, clear_gpu_provider, ready_gpu_provider};
use abra_core::{Channels, Color, Image};
use canvas::{AddCanvasOptions, Canvas, DropShadow, LayerEffects};

fn card(p_width: u32, p_height: u32) -> Image {
  let mut pixels = Vec::new();
  for y in 0..p_height {
    for x in 0..p_width {
      // A rounded card with detail inside, and clear outside.
      let (dx, dy) = ((x as f32 - p_width as f32 / 2.0).abs() - p_width as f32 / 2.0 + 20.0, (y as f32 - p_height as f32 / 2.0).abs() - p_height as f32 / 2.0 + 20.0);
      let inside = dx.max(0.0).hypot(dy.max(0.0)) < 20.0;
      pixels.extend_from_slice(&if inside { [(x * 255 / p_width) as u8, (y * 255 / p_height) as u8, 90, 255] } else { [0, 0, 0, 0] });
    }
  }
  Image::new_from_pixels(p_width, p_height, pixels, Channels::RGBA)
}

fn composed() -> Vec<u8> {
  let root = Canvas::new_blank("root", 600, 480);
  let back = root.add_canvas(Canvas::new_blank("back", 600, 480), AddCanvasOptions::new().with_position(0, 0));
  back.add_layer_from_image("back", Image::new_from_color(600, 480, Color::from_rgba(235, 235, 220, 255)), None);
  let cell = root.add_canvas(Canvas::new_blank("cell", 300, 240), AddCanvasOptions::new().with_position(120, 100));
  cell.add_layer_from_image("card", card(300, 240), None);
  cell.set_effects(LayerEffects::new().with_drop_shadow(DropShadow::new().with_distance(14).with_size(40).with_opacity(0.5)));
  root.as_image().rgba().to_vec()
}

#[test]
fn a_wide_shadow_made_small_on_the_gpu_matches_the_cpu() {
  gpu::register();
  assert!(ready_gpu_provider(Hardware::Gpu).is_some(), "this test needs a GPU");
  let on_gpu = composed();
  clear_gpu_provider();
  let on_cpu = composed();
  assert_eq!(on_gpu.len(), on_cpu.len());
  let total: u64 = on_gpu.iter().zip(&on_cpu).map(|(a, b)| a.abs_diff(*b) as u64).sum();
  let mean = total as f64 / on_gpu.len() as f64;
  let worst = on_gpu.iter().zip(&on_cpu).map(|(a, b)| a.abs_diff(*b)).max().unwrap_or(0);
  println!("mean difference {mean:.3}, worst {worst}");
  // A soft shadow made at a quarter or an eighth of the size is the same shadow to within a few levels of the 255.
  assert!(mean < 1.5, "the shadows differ by {mean} on average");
  assert!(worst < 30, "the shadows differ by {worst} at the most");
}
