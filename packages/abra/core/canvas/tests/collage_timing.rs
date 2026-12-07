//! A measurement, not a check: how long a collage of full-size photos takes to build and to change.
//! Run it with `cargo test -p canvas --release --test collage_timing -- --ignored --nocapture`.

use abra_core::{Color, Image};
use canvas::{AddCanvasOptions, Canvas, CoverView};
use std::sync::Arc;
use std::time::Instant;

/// Builds the canvases the way the collage plugin does: a collage, and in each cell an area canvas holding the full-size photo canvas.
fn collage(photo: &Arc<Image>, cells: u32, cell: u32) -> (Canvas<'static>, Vec<Canvas<'static>>) {
  let side = (cells as f32).sqrt().ceil() as u32;
  let root = Canvas::new_blank("Collage", side * cell, side * cell);
  let mut pictures = Vec::new();
  for index in 0..cells {
    let (width, height) = photo.dimensions::<u32>();
    let area = Canvas::new_blank("Photo area", cell, cell);
    let picture = Canvas::new_blank("Photo", width, height);
    picture.add_layer_from_image("photo", photo.clone(), None);
    let in_area = area.add_canvas(picture, None);
    root.add_canvas(area, AddCanvasOptions::new().with_position(((index % side) * cell) as i32, ((index / side) * cell) as i32));
    in_area.set_view_in_frame((cell, cell), CoverView::new());
    pictures.push(in_area);
  }
  (root, pictures)
}

#[test]
#[ignore = "a measurement, not a check: run it with --release --ignored --nocapture"]
fn how_long_a_collage_of_twelve_megapixel_photos_takes() {
  let photo = Arc::new(Image::new_from_color(4000, 3000, Color::from_rgba(120, 80, 40, 255)));
  let started = Instant::now();
  let (root, pictures) = collage(&photo, 9, 400);
  println!("build the canvases: {:?}", started.elapsed());

  let started = Instant::now();
  root.as_image();
  println!("first compose of 9 cells: {:?}", started.elapsed());

  for round in 0..3 {
    let started = Instant::now();
    pictures[0].set_view_in_frame((400, 400), CoverView::new().with_zoom(1.5 + round as f32 * 0.1).with_pan(round as f32 * 5.0, 0.0));
    root.as_image();
    println!("one cell zoomed, compose: {:?}", started.elapsed());
  }

  for round in 0..3 {
    let started = Instant::now();
    pictures[0].set_view_in_frame((400, 400), CoverView::new().with_turn(5.0 + round as f32));
    root.as_image();
    println!("one cell turned, compose: {:?}", started.elapsed());
  }
}

#[test]
#[ignore = "a measurement, not a check: run it with --release --ignored --nocapture"]
fn where_the_time_of_one_cell_goes() {
  use abra_core::image::gpu::Hardware;
  use abra_core::{TransformAlgorithm, transform};
  let photo = Image::new_from_color(4000, 3000, Color::from_rgba(120, 80, 40, 255));
  for hardware in [Hardware::Cpu, Hardware::Auto] {
    for _ in 0..3 {
      let mut copy = photo.clone();
      let started = Instant::now();
      transform().with_algorithm(TransformAlgorithm::Lanczos).with_scale(0.133).with_hardware(hardware).apply(&mut copy);
      println!("{hardware:?} lanczos 12MP to 533x400: {:?}", started.elapsed());
    }
  }
}

/// The collage the plugin makes for Random with a Polaroid card: 50 cells of 16 to 30 percent of the shorter side, each grown by a scale of
/// 1 to 3 about its middle, turned from -30 to 30 degrees, with a drop shadow if asked. Each cell holds a photo shrunk to cover it, no
/// bigger than the 4000 x 3000 original.
fn random_polaroids(canvas_size: (u32, u32), scale: (f32, f32), shadow: bool, photo_limit: Option<(u32, u32)>) -> (Canvas<'static>, Vec<Canvas<'static>>) {
  use canvas::{DropShadow, LayerEffects};
  let root = Canvas::new_blank("Collage", canvas_size.0, canvas_size.1);
  let shorter = canvas_size.0.min(canvas_size.1) as f32;
  let mut made = Vec::new();
  for index in 0..50u32 {
    // Cheap repeatable numbers in 0..1.
    let number = |salt: u32| ((index * 7919 + salt * 104729) % 1000) as f32 / 1000.0;
    let side = shorter * (0.16 + 0.14 * number(1));
    let grown = (side * (scale.0 + (scale.1 - scale.0) * number(2))).round() as u32;
    let edge = (grown as f32 * 0.035) as u32;
    let bottom = (grown as f32 * 0.12) as u32;
    let (width, height) = (grown - 2 * edge, grown - edge - bottom);
    // The photo covers the picture's space, and is kept no bigger than `photo_limit` (a quarter of the collage) when there is one.
    let (cover_width, cover_height) = match photo_limit {
      Some((limit_width, limit_height)) => (width.max(limit_width), height.max(limit_height)),
      None => (4000, 3000),
    };
    let fit = (cover_width as f32 / 4000.0).max(cover_height as f32 / 3000.0).min(1.0);
    let photo = Arc::new(Image::new_from_color((4000.0 * fit) as u32, (3000.0 * fit) as u32, Color::from_rgba(120, 80, 40, 255)));
    let cell = Canvas::new_blank("Cell", grown, grown);
    if shadow {
      let drop = DropShadow::new().with_distance(grown as f64 * 0.02).with_size(grown as f64 * 0.03);
      cell.set_effects(LayerEffects::new().with_drop_shadow(drop));
    }
    let card = Canvas::new_blank("Card", grown, grown);
    card.add_layer_from_image("card", Arc::new(Image::new_from_color(grown, grown, Color::white())), None);
    cell.add_canvas(card, AddCanvasOptions::new().with_position(0, 0));
    let area = Canvas::new_blank("Photo area", width, height);
    let (photo_width, photo_height) = photo.dimensions::<u32>();
    let picture = Canvas::new_blank("Photo", photo_width, photo_height);
    picture.add_layer_from_image("photo", photo, None);
    let in_area = area.add_canvas(picture, None);
    in_area.set_view_in_frame((width, height), CoverView::new());
    cell.add_canvas(area, AddCanvasOptions::new().with_position(edge as i32, edge as i32));
    let in_root = root.add_canvas(
      cell,
      AddCanvasOptions::new().with_position((number(3) * canvas_size.0 as f32) as i32 - (grown / 2) as i32, (number(4) * canvas_size.1 as f32) as i32 - (grown / 2) as i32),
    );
    in_root.set_rotation(Some(-30.0 + 60.0 * number(5)));
    made.push(in_root);
  }
  (root, made)
}

#[test]
#[ignore = "a measurement, not a check: run it with --release --ignored --nocapture"]
fn where_the_time_of_fifty_random_polaroids_goes() {
  let canvas_size = (4000, 3000);
  let quarter = Some((canvas_size.0 / 4, canvas_size.1 / 4));
  // The CPU first, then the GPU: registering the GPU is for the whole program, and the CPU's pictures are what the library makes without one.
  for on_gpu in [false, true] {
    if on_gpu {
      gpu::register();
      assert!(abra_core::image::gpu::ready_gpu_provider(abra_core::image::gpu::Hardware::Gpu).is_some(), "this needs a GPU");
    }
    for (name, scale, shadow, limit) in [
      ("scale 1-3, shadow", (1.0, 3.0), true, quarter),
      ("scale 1-3, no shadow", (1.0, 3.0), false, quarter),
      ("scale 1, shadow", (1.0, 1.0), true, quarter),
      ("scale 1, no shadow", (1.0, 1.0), false, quarter),
    ] {
      let started = Instant::now();
      let (root, cells) = random_polaroids(canvas_size, scale, shadow, limit);
      let built = started.elapsed();
      let started = Instant::now();
      root.as_image().rgba();
      let first = started.elapsed();
      let started = Instant::now();
      cells[0].set_rotation(Some(12.0));
      root.as_image().rgba();
      let one = started.elapsed();
      let started = Instant::now();
      for (index, cell) in cells.iter().enumerate() {
        cell.set_rotation(Some(index as f32));
      }
      root.as_image().rgba();
      let all = started.elapsed();
      println!("{} {name}: build {built:?}, first compose {first:?}, one cell turned {one:?}, every cell turned {all:?}", if on_gpu { "GPU" } else { "CPU" });
    }
  }
}

#[test]
#[ignore = "a measurement, not a check: run it with --release --ignored --nocapture"]
fn how_the_first_compose_of_fifty_random_polaroids_splits() {
  let canvas_size = (4000, 3000);
  let quarter = Some((canvas_size.0 / 4, canvas_size.1 / 4));
  for on_gpu in [false, true] {
    if on_gpu {
      gpu::register();
    }
    for (name, scale, shadow) in [("scale 1-3, shadow", (1.0, 3.0), true), ("scale 1-3, no shadow", (1.0, 3.0), false), ("scale 1, no shadow", (1.0, 1.0), false)] {
      let (root, cells) = random_polaroids(canvas_size, scale, shadow, quarter);
      // Each cell on its own: its card, its photo shrunk to its frame, and its shadow.
      let started = Instant::now();
      for cell in &cells {
        cell.as_image().rgba();
      }
      let in_cells = started.elapsed();
      // The root then only has to scale, turn and lay the cells over each other.
      let started = Instant::now();
      root.as_image().rgba();
      let in_root = started.elapsed();
      println!("{} {name}: the cells {in_cells:?}, then the root {in_root:?}", if on_gpu { "GPU" } else { "CPU" });
    }
  }
}

#[test]
#[ignore = "a measurement, not a check: run it with --release --ignored --nocapture"]
fn how_the_shadow_time_depends_on_its_blur() {
  use canvas::{DropShadow, LayerEffects};
  for on_gpu in [false, true] {
    if on_gpu {
      gpu::register();
    }
    for side in [800u32, 2000] {
      for blur in [0.0f64, 8.0, 24.0, 60.0, 120.0] {
        let cell = Canvas::new_blank("Cell", side, side);
        cell.add_layer_from_image("card", Arc::new(Image::new_from_color(side, side, Color::white())), None);
        if blur > 0.0 {
          cell.set_effects(LayerEffects::new().with_drop_shadow(DropShadow::new().with_distance(side as f64 * 0.02).with_size(blur)));
        }
        cell.as_image().rgba();
        // The first run may start the GPU, so it is the second that is timed, after a change that makes the cell compose again.
        cell.set_rotation(None);
        let started = Instant::now();
        cell.add_layer_from_image("dot", Arc::new(Image::new_from_color(2, 2, Color::white())), None);
        cell.as_image().rgba();
        println!("{} {side}px cell, shadow blur {blur}: {:?}", if on_gpu { "GPU" } else { "CPU" }, started.elapsed());
      }
    }
  }
}
