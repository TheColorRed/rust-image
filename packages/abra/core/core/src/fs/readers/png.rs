use crate::{Channels, Image};
use png::Decoder;
use std::fs::File;
use std::io::{BufRead, BufReader, Seek};

/// Reads a PNG file and returns the image data
pub fn read_png(p_file: impl Into<String>) -> Result<Image, String> {
  let p_file = File::open(p_file.into()).map_err(|e| e.to_string())?;
  // Larger buffer for better IO performance on large PNGs
  decode_png(BufReader::with_capacity(1 << 20, p_file)) // 1 MiB
}

/// Decodes PNG data from any reader (a file, or bytes held in memory).
pub fn decode_png(p_reader: impl BufRead + Seek) -> Result<Image, String> {
  let decoder = Decoder::new(p_reader);
  let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
  let output_size = reader.output_buffer_size().ok_or("Failed to get buffer size")?;
  let mut buf = vec![0; output_size];
  let info = reader.next_frame(&mut buf).map_err(|e| e.to_string())?;
  let bytes = &buf[..info.buffer_size()];

  let width = info.width as u32;
  let height = info.height as u32;
  let pixels = bytes.to_vec();

  let channels = match info.color_type {
    png::ColorType::Rgb => Channels::RGB,
    png::ColorType::Rgba => Channels::RGBA,
    other => return Err(format!("Unsupported PNG color type {other:?}")),
  };

  Ok(Image::new_from_pixels(width, height, pixels, channels))
}
