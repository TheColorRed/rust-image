use crate::Image;
use crate::fs::ImageFormat;
use crate::fs::writer_options::WriterOptions;
use crate::fs::writers::{avif::encode_avif, gif::encode_gif, jpeg::encode_jpg, png::encode_png, svg::encode_svg, webp::encode_webp};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;

/// Encodes the image in `p_format` and returns it as base64 text, without touching the file system.
///
/// Every format that can be written to a file can be written here. SVG is the markup from `encode_svg`.
pub fn write_base64(
  p_image: &Image, p_format: ImageFormat, p_options: &Option<WriterOptions>,
) -> Result<String, String> {
  let bytes = match p_format {
    ImageFormat::Png => encode_png(p_image, p_options)?,
    ImageFormat::Jpeg => encode_jpg(p_image, p_options)?,
    ImageFormat::Gif => encode_gif(p_image, p_options)?,
    ImageFormat::Webp => encode_webp(p_image, p_options)?,
    ImageFormat::Avif => encode_avif(p_image, p_options)?,
    ImageFormat::Svg => encode_svg(p_image, p_options)?.into_bytes(),
    ImageFormat::Base64 => return Err("Base64 is read only, so it cannot be written as base64".to_string()),
  };
  Ok(STANDARD.encode(bytes))
}
