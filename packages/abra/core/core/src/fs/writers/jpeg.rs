use crate::Image;
use crate::fs::writer_options::WriterOptions;
use std::fs::write;
use turbojpeg::PixelFormat::RGB;
use turbojpeg::compress;

/// Writes the image data to a JPEG file
pub fn write_jpg(p_file: impl Into<String>, p_image: &Image, p_options: &Option<WriterOptions>) -> Result<(), String> {
  let jpeg_data = encode_jpg(p_image, p_options)?;
  write(p_file.into().as_str(), &jpeg_data).map_err(|e| e.to_string())
}

/// Encodes the image as JPEG bytes.
pub fn encode_jpg(p_image: &Image, p_options: &Option<WriterOptions>) -> Result<Vec<u8>, String> {
  let quality = match p_options {
    Some(o) => o.quality,
    None => 100,
  };

  let (width, height) = p_image.dimensions::<u32>();

  // Convert our RGBA image to an RGB buffer (JPEG doesn't support alpha)
  let rgb_pixels = p_image.rgb();

  // Build a turbojpeg Image<&[u8]> describing our RGB pixels
  let tj_image = turbojpeg::Image {
    pixels: &rgb_pixels[..],
    width: width as usize,
    pitch: (width as usize) * 3, // 3 bytes per pixel for RGB
    height: height as usize,
    format: RGB,
  };

  // Compress into JPEG using TurboJPEG
  let jpeg_data = compress(tj_image, quality as i32, turbojpeg::Subsamp::Sub2x2).map_err(|e| e.to_string())?;
  Ok(jpeg_data.to_vec())
}
