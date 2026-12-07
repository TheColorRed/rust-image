//! A canvas scaled and turned inside another is blended in by the GPU in one step, with the scale and the turn done as the picture is read,
//! and gives the picture the CPU makes by scaling and turning it first. This file has one test because it switches the GPU off to make the
//! CPU's picture, and the switch is for the whole program.

use abra_core::image::gpu::{Hardware, clear_gpu_provider, ready_gpu_provider};
use abra_core::{Channels, Color, Image};
use canvas::{AddCanvasOptions, Canvas, DropShadow, LayerEffects};
use std::sync::Mutex;

/// Both tests switch the GPU on or off, which is for the whole program, so they run one at a time.
static GPU_SWITCH: Mutex<()> = Mutex::new(());

/// A picture with detail in every part, so a wrong place or turn shows.
fn picture(p_width: u32, p_height: u32) -> Image {
  let mut pixels = Vec::new();
  for y in 0..p_height {
    for x in 0..p_width {
      let stripe = if (x / 6 + y / 6) % 2 == 0 { 40 } else { 220 };
      pixels.extend_from_slice(&[(x * 255 / p_width) as u8, (y * 255 / p_height) as u8, stripe, 255]);
    }
  }
  Image::new_from_pixels(p_width, p_height, pixels, Channels::RGBA)
}

fn composed() -> Vec<u8> {
  let root = Canvas::new_blank("root", 220, 180);
  // A canvas draws its own layers over its children, so the background is a child, the first one.
  let back = root.add_canvas(Canvas::new_blank("back", 220, 180), AddCanvasOptions::new().with_position(0, 0));
  back.add_layer_from_image("back", Image::new_from_color(220, 180, Color::from_rgba(230, 230, 200, 255)), None);
  let cells: [(i32, i32, Option<f32>, f32); 5] =
    [(10, 10, Some(25.0), 1.5), (120, 20, Some(-40.0), 0.6), (20, 100, None, 1.0), (130, 100, Some(90.0), 1.0), (80, 90, None, 0.3)];
  let mut handles = Vec::new();
  for (x, y, turn, scale) in cells {
    let cell = Canvas::new_blank("cell", 60, 50);
    cell.add_layer_from_image("photo", picture(60, 50), None);
    // The first cell has a shadow and the second a canvas turned inside it, so what is blended into the root is a picture that was made by a chain
    // of its own, which the GPU keeps where it is made.
    if x == 10 {
      cell.set_effects(LayerEffects::new().with_drop_shadow(DropShadow::new().with_distance(4).with_size(5)));
    }
    if x == 120 {
      let inner = cell.add_canvas(Canvas::new_blank("inner", 30, 24), AddCanvasOptions::new().with_position(10, 12));
      inner.add_layer_from_image("inner", picture(30, 24), None);
      inner.set_rotation(Some(15.0));
    }
    let placed = root.add_canvas(cell, AddCanvasOptions::new().with_position(x, y));
    placed.set_rotation(turn);
    placed.set_scale(scale);
    handles.push(placed);
  }
  root.as_image().rgba().to_vec()
}

#[test]
fn canvases_scaled_and_turned_inside_another_match_the_cpu() {
  let _guard = GPU_SWITCH.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  gpu::register();
  assert!(ready_gpu_provider(Hardware::Gpu).is_some(), "this test needs a GPU");
  let on_gpu = composed();
  clear_gpu_provider();
  let on_cpu = composed();
  assert_eq!(on_gpu.len(), on_cpu.len());
  let total: u64 = on_gpu.iter().zip(&on_cpu).map(|(a, b)| a.abs_diff(*b) as u64).sum();
  let mean = total as f64 / on_gpu.len() as f64;
  let far = on_gpu.iter().zip(&on_cpu).filter(|(a, b)| a.abs_diff(**b) > 40).count();
  println!("mean difference {mean:.3}, values more than 40 apart: {far} of {}", on_gpu.len());
  // The edges of a turned picture are sampled at a spot that is a rounding away from the CPU's, so a few edge values differ; the rest match.
  assert!(mean < 1.0, "the pictures differ by {mean} on average");
  assert!(far < on_gpu.len() / 100, "{far} values are more than 40 apart");
}

#[test]
fn the_gpu_runs_a_placed_blend_without_falling_back() {
  let _guard = GPU_SWITCH.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  use abra_core::image::recipe::{gpu_run, lay_over_placed};
  use abra_core::{BlendMode, Placement};
  gpu::register();
  let provider = ready_gpu_provider(Hardware::Gpu).expect("this test needs a GPU");
  let mut base = Image::new_from_color(80, 60, Color::from_rgba(230, 230, 200, 255));
  let placement = Placement { middle_in_picture: (30.0, 25.0), middle_in_base: (40.0, 30.0), scale: 1.2, rotation: 30.0 };
  lay_over_placed(&mut base, &picture(60, 50), placement, BlendMode::Normal, 1.0);
  let (root, passes) = gpu_run(&base).expect("a placed blend waits as a GPU run when there is a GPU");
  let made = (provider.process)(&passes, 80, 60, root.rgba());
  assert!(made.is_ok(), "the GPU could not run the placed blend: {:?}", made.err());
}

#[test]
fn a_picture_made_by_a_chain_is_blended_in_from_the_gpu_without_going_through_the_cpu() {
  use abra_core::image::recipe::{gpu_run, lay_over_placed};
  use abra_core::{BlendMode, Placement};
  let _guard = GPU_SWITCH.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  gpu::register();
  let provider = ready_gpu_provider(Hardware::Gpu).expect("this test needs a GPU");
  let placement = |x: f32| Placement { middle_in_picture: (30.0, 25.0), middle_in_base: (x, 30.0), scale: 1.0, rotation: 20.0 };
  // A picture that is a chain of its own: a photo laid over a clear image.
  let mut made = Image::new(60, 50);
  lay_over_placed(&mut made, &picture(60, 50), Placement { middle_in_picture: (30.0, 25.0), middle_in_base: (30.0, 25.0), scale: 1.0, rotation: 0.0 }, BlendMode::Normal, 1.0);
  assert!(made.deferred().is_some(), "the picture waits for the GPU");
  let mut base = Image::new_from_color(100, 60, Color::from_rgba(230, 230, 200, 255));
  lay_over_placed(&mut base, &made, placement(50.0), BlendMode::Normal, 1.0);
  let (root, passes) = gpu_run(&base).expect("the blend waits as a GPU run");
  let blend = passes.last().and_then(|effect| effect.first()).expect("the blend is the last pass");
  assert!(blend.aux_texture.is_some(), "the picture is read from where the GPU made it");
  assert!(blend.aux.is_none(), "its pixels were not copied to the CPU and uploaded again");
  assert!(made.deferred().is_some(), "and nothing made the picture's pixels on the CPU");
  let from_the_gpu = (provider.process)(&passes, 100, 60, root.rgba()).expect("the GPU runs it");
  // The same picture, with the GPU told to read pixels (the chain was made on the CPU first), is what the kept picture gives.
  let mut by_pixels = Image::new_from_color(100, 60, Color::from_rgba(230, 230, 200, 255));
  made.rgba();
  lay_over_placed(&mut by_pixels, &made, placement(50.0), BlendMode::Normal, 1.0);
  assert_eq!(from_the_gpu, by_pixels.rgba().to_vec());
}

#[test]
fn a_flat_card_made_on_the_gpu_is_the_card_the_cpu_makes() {
  use abra_core::image::recipe::flat_color;
  let _guard = GPU_SWITCH.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  let card = |p_flat: bool| {
    let root = Canvas::new_blank("root", 90, 70);
    let cell = root.add_canvas(Canvas::new_blank("cell", 70, 54), AddCanvasOptions::new().with_position(10, 8));
    let backing = cell.add_canvas(Canvas::new_blank("card", 70, 54), AddCanvasOptions::new().with_position(0, 0));
    let white = Color::from_rgba(255, 250, 240, 255);
    backing.add_layer_from_image("card", if p_flat { flat_color(70, 54, white) } else { Image::new_from_color(70, 54, white) }, None);
    let photo = cell.add_canvas(Canvas::new_blank("photo", 60, 40), AddCanvasOptions::new().with_position(5, 5));
    photo.add_layer_from_image("photo", picture(60, 40), None);
    root.as_image().rgba().to_vec()
  };
  gpu::register();
  assert!(ready_gpu_provider(Hardware::Gpu).is_some(), "this test needs a GPU");
  let flat_on_gpu = card(true);
  let plain_on_gpu = card(false);
  clear_gpu_provider();
  let flat_on_cpu = card(true);
  assert_eq!(flat_on_gpu, plain_on_gpu, "a flat color made on the GPU is the color a buffer of pixels gives");
  assert_eq!(flat_on_cpu, plain_on_gpu, "and so is the CPU's");
}

#[test]
fn a_flat_card_is_written_by_the_blend_with_no_texture_and_no_run_of_its_own() {
  use abra_core::image::recipe::{flat_color, gpu_run, lay_over};
  use abra_core::BlendMode;
  let _guard = GPU_SWITCH.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  gpu::register();
  assert!(ready_gpu_provider(Hardware::Gpu).is_some(), "this test needs a GPU");
  let card = flat_color(40, 30, Color::from_rgba(250, 245, 235, 255));
  let mut base = Image::new(60, 50);
  lay_over(&mut base, &card, (5, 4), BlendMode::Normal, 1.0);
  let (_root, passes) = gpu_run(&base).expect("the blend waits as a GPU run");
  let blend = passes.last().and_then(|effect| effect.first()).expect("the blend is the last pass");
  assert!(blend.aux_texture.is_none(), "no picture of the card was made on the GPU to read");
  let aux = blend.aux.as_ref().expect("the pipeline reads a texture, which is a pixel the shader does not look at");
  assert_eq!((aux.width, aux.height), (1, 1));
  // The card is where it was laid, in its color, and nothing is outside it.
  let pixels = base.rgba().to_vec();
  let at = |x: usize, y: usize| &pixels[(y * 60 + x) * 4..(y * 60 + x) * 4 + 4];
  assert_eq!(at(5, 4), [250, 245, 235, 255]);
  assert_eq!(at(44, 33), [250, 245, 235, 255]);
  assert_eq!(at(4, 4), [0, 0, 0, 0]);
  assert_eq!(at(45, 33), [0, 0, 0, 0]);
  assert_eq!(at(5, 34), [0, 0, 0, 0]);
}

#[test]
fn a_flat_canvas_inside_another_is_drawn_without_a_picture_of_its_own() {
  use abra_core::image::recipe::{flat_color, gpu_run};
  let _guard = GPU_SWITCH.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  gpu::register();
  assert!(ready_gpu_provider(Hardware::Gpu).is_some(), "this test needs a GPU");
  let root = Canvas::new_blank("cell", 60, 50);
  let card = root.add_canvas(Canvas::new_blank("card", 60, 50), AddCanvasOptions::new().with_position(0, 0));
  card.add_layer_from_image("card", flat_color(60, 50, Color::white()), None);
  let (_, passes) = gpu_run(&root.as_image()).expect("the canvas waits as a GPU run");
  assert!(passes.iter().flatten().all(|pass| pass.aux_texture.is_none()), "the card was made as a picture first");
}

#[test]
fn the_shadow_of_a_flat_picture_is_the_shadow_s_color() {
  use abra_core::image::recipe::{flat_color, lay_over_shape};
  let _guard = GPU_SWITCH.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  gpu::register();
  let mut base = Image::new(10, 10);
  lay_over_shape(&mut base, &flat_color(4, 4, Color::white()), (2, 2), [10, 20, 30], 128, abra_core::BlendMode::Normal, 1.0);
  assert_eq!(base.get_pixel(3, 3), Some((10, 20, 30, 255)));
}

#[test]
fn a_canvas_shrunk_a_lot_is_the_mean_of_its_pixels_and_not_a_few_of_them() {
  let _guard = GPU_SWITCH.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  // One white column in every eight, which a sampler that skips pixels sees as all white in places and not at all in others.
  let pixels = (0..160 * 160).flat_map(|at| if at % 160 % 8 == 3 { [255, 255, 255, 255] } else { [0, 0, 0, 255] }).collect::<Vec<u8>>();
  let shrunk = || {
    let root = Canvas::new_blank("root", 160, 160);
    let child = root.add_canvas(Canvas::new_blank("child", 160, 160), AddCanvasOptions::new().with_position(0, 0));
    child.add_layer_from_image("lines", Image::new_from_pixels(160, 160, pixels.clone(), Channels::RGBA), None);
    child.set_scale(0.125);
    let image = root.as_image();
    (73..87).map(|x| image.get_pixel(x, 80).unwrap()).collect::<Vec<_>>()
  };
  gpu::register();
  let on_gpu = shrunk();
  clear_gpu_provider();
  for (what, row) in [("GPU", on_gpu), ("CPU", shrunk())] {
    assert!(row.iter().all(|pixel| pixel.0.abs_diff(32) <= 3 && pixel.3 == 255), "{what}: {row:?}");
  }
}

#[test]
fn a_cell_made_again_after_its_in_between_pictures_were_dropped_is_the_same_cell() {
  let _guard = GPU_SWITCH.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  gpu::register();
  assert!(ready_gpu_provider(Hardware::Gpu).is_some(), "this test needs a GPU");
  let collage = |p_shadow_first: bool| {
    let root = Canvas::new_blank("root", 220, 180);
    let back = root.add_canvas(Canvas::new_blank("back", 220, 180), AddCanvasOptions::new().with_position(0, 0));
    back.add_layer_from_image("back", Image::new_from_color(220, 180, Color::from_rgba(230, 230, 200, 255)), None);
    let cell = root.add_canvas(Canvas::new_blank("cell", 120, 90), AddCanvasOptions::new().with_position(40, 30));
    let card = cell.add_canvas(Canvas::new_blank("card", 120, 90), AddCanvasOptions::new().with_position(0, 0));
    card.add_layer_from_image("card", abra_core::image::recipe::flat_color(120, 90, Color::white()), None);
    let area = cell.add_canvas(Canvas::new_blank("area", 100, 70), AddCanvasOptions::new().with_position(10, 10));
    let photo = area.add_canvas(Canvas::new_blank("photo", 60, 40), AddCanvasOptions::new().with_position(0, 0));
    photo.add_layer_from_image("photo", picture(60, 40), None);
    photo.set_scale(1.7);
    let shadow = || LayerEffects::new().with_drop_shadow(DropShadow::new().with_distance(4).with_size(12));
    cell.set_rotation(Some(12.0));
    if p_shadow_first {
      cell.set_effects(shadow());
      root.as_image().rgba();
    } else {
      // The cell is made without a shadow, and then with one, made again from what it was made from the first time.
      root.as_image().rgba();
      cell.set_effects(shadow());
    }
    root.as_image().rgba().to_vec()
  };
  assert_eq!(collage(false), collage(true), "a cell made again is not the cell it was");
}
