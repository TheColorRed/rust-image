use crate::Image;
use crate::fs::writer_options::WriterOptions;
use image_webp as webp;
use webp::ColorType::Rgba8;

/// Writes the image data to a WebP file.
///
/// With `p_options`, the image is encoded lossy at its `quality` (0 to 100), which makes a much smaller file than the
/// lossless encoding. Without options it is encoded lossless, so every pixel is kept as it is.
pub fn write_webp(p_file: impl Into<String>, p_img: &Image, p_options: &Option<WriterOptions>) -> Result<(), String> {
  std::fs::write(p_file.into(), encode_webp(p_img, p_options)?).map_err(|e| e.to_string())
}

/// Encodes the image as WebP bytes, lossy with options and lossless without (see [`write_webp`]).
pub fn encode_webp(p_img: &Image, p_options: &Option<WriterOptions>) -> Result<Vec<u8>, String> {
  let (width, height) = p_img.dimensions::<u32>();

  if let Some(options) = p_options {
    // `encode` panics when libwebp cannot encode the image (a side over 16383 pixels, or too little memory), and a panic
    // while the image is locked poisons the lock for good. `encode_simple` returns the failure instead.
    let encoded = libwebp::Encoder::from_rgba(p_img.rgba(), width, height)
      .encode_simple(false, options.quality.min(100) as f32)
      .map_err(|error| format!("WebP encoding failed: {error:?}"))?;
    return Ok(encoded.to_vec());
  }

  let mut bytes = Vec::new();
  webp::WebPEncoder::new(&mut bytes).encode(p_img.rgba(), width, height, Rgba8).map_err(|e| e.to_string())?;
  Ok(bytes)
}
