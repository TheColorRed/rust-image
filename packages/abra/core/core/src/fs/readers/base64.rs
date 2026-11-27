use crate::Image;
use crate::fs::readers::{
  avif::decode_avif, gif::decode_gif, jpeg::decode_jpg, png::decode_png, svg::decode_svg, webp::decode_webp,
};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use std::io::Cursor;

/// Reads an image from base64 text, such as the pictures an image service returns.
///
/// The text may be plain base64 or a `data:image/...;base64,` URI, and may contain line breaks. The format (PNG or JPEG) is
/// found from the decoded bytes, not from the text.
pub fn read_base64(p_data: &str) -> Result<Image, String> {
  let encoded = p_data.split_once(";base64,").map_or(p_data, |(_, rest)| rest);
  let encoded: String = encoded.chars().filter(|c| !c.is_whitespace()).collect();
  let bytes = STANDARD.decode(encoded).map_err(|e| format!("Invalid base64: {e}"))?;
  if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
    decode_png(Cursor::new(bytes))
  } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
    decode_jpg(&bytes)
  } else if bytes.starts_with(b"GIF8") {
    decode_gif(Cursor::new(bytes))
  } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
    decode_webp(Cursor::new(bytes))
  } else if bytes.get(4..8) == Some(b"ftyp") && matches!(bytes.get(8..12), Some(b"avif" | b"avis")) {
    decode_avif(&bytes)
  } else if String::from_utf8_lossy(&bytes[..bytes.len().min(1024)]).contains("<svg") {
    decode_svg(&bytes, None)
  } else {
    Err("The base64 data is not a PNG, JPEG, GIF, WebP, AVIF or SVG image".to_string())
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::fs::{ImageFormat, write_base64};
  use primitives::Color;

  #[test]
  fn png_round_trips_exactly() {
    let image = Image::new_from_color(8, 6, Color::from_rgba(200, 40, 40, 255));
    let text = write_base64(&image, ImageFormat::Png, None).unwrap();
    let loaded = read_base64(&text).unwrap();
    assert_eq!(loaded.dimensions::<u32>(), (8, 6));
    assert_eq!(&loaded.rgba()[..4], &[200, 40, 40, 255]);
  }

  #[test]
  fn jpeg_and_data_uris_are_read() {
    let image = Image::new_from_color(16, 16, Color::from_rgba(10, 200, 10, 255));
    let text = write_base64(&image, ImageFormat::Jpeg, None).unwrap();
    let loaded = read_base64(&format!("data:image/jpeg;base64,{text}")).unwrap();
    assert_eq!(loaded.dimensions::<u32>(), (16, 16));
  }

  #[test]
  fn every_writable_format_round_trips() {
    let image = Image::new_from_color(16, 12, Color::from_rgba(200, 40, 40, 255));
    for format in [ImageFormat::Gif, ImageFormat::Webp, ImageFormat::Avif] {
      let text = write_base64(&image, format, None).unwrap();
      let loaded = read_base64(&text).unwrap_or_else(|e| panic!("{format:?}: {e}"));
      assert_eq!(loaded.dimensions::<u32>(), (16, 12), "{format:?}");
    }
  }

  #[test]
  fn svg_is_written_as_markup_and_read_back() {
    use base64::Engine;
    let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="7"><rect width="10" height="7" fill="red"/></svg>"#;
    let loaded = read_base64(&STANDARD.encode(svg)).unwrap();
    assert_eq!(loaded.dimensions::<u32>(), (10, 7));
    // Written SVG embeds the picture as a PNG; reading it renders that PNG at the same size.
    let text = write_base64(&loaded, ImageFormat::Svg, None).unwrap();
    let again = read_base64(&text).unwrap();
    assert_eq!(again.dimensions::<u32>(), (10, 7));
    assert_eq!(&again.rgba()[..4], &[255, 0, 0, 255]);
  }

  #[test]
  fn bad_text_is_an_error() {
    assert!(read_base64("not base64!").is_err());
    assert!(read_base64("aGVsbG8=").is_err());
  }
}
