use std::fs::read;

use turbojpeg::PixelFormat::RGB as rgb;
use turbojpeg::decompress;

use crate::Channels;
use crate::Image;

/// Reads a JPEG file and returns the image data.
/// - `p_file`: the path to the JPEG file to read.
pub fn read_jpg(p_file: impl Into<String>) -> Result<Image, String> {
  decode_jpg(&read(p_file.into()).map_err(|e| e.to_string())?)
}

/// Decodes JPEG bytes held in memory.
pub fn decode_jpg(p_bytes: &[u8]) -> Result<Image, String> {
  let data = decompress(p_bytes, rgb).map_err(|e| e.to_string())?;
  Ok(Image::new_from_pixels(data.width as u32, data.height as u32, data.pixels, Channels::RGB))
}
