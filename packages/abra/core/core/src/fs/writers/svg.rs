use crate::Image;
use crate::fs::writer_options::WriterOptions;
use crate::fs::writers::png::encode_png;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;

/// Writes the image as an SVG file (see [`encode_svg`]) and returns the markup that was written.
pub fn write_svg(p_file: impl Into<String>, p_image: &Image, p_options: &Option<WriterOptions>) -> Result<String, String> {
  let markup = encode_svg(p_image, p_options)?;
  std::fs::write(p_file.into(), &markup).map_err(|e| e.to_string())?;
  Ok(markup)
}

/// Encodes the image as inline `<svg>` markup: an SVG element that holds the picture as a base64 PNG, so it is valid SVG
/// and can also be pasted straight into an HTML page.
pub fn encode_svg(p_image: &Image, p_options: &Option<WriterOptions>) -> Result<String, String> {
  let (width, height) = p_image.dimensions::<u32>();
  let png = STANDARD.encode(encode_png(p_image, p_options)?);
  let href = format!("data:image/png;base64,{png}");
  let picture = svg::node::element::Image::new()
    .set("width", width)
    .set("height", height)
    .set("href", href.as_str())
    .set("xlink:href", href.as_str());
  let document = svg::Document::new()
    .set("xmlns:xlink", "http://www.w3.org/1999/xlink")
    .set("width", width)
    .set("height", height)
    .set("viewBox", (0, 0, width, height))
    .add(picture);
  Ok(document.to_string())
}
