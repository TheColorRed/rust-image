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
