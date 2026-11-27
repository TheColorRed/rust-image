use crate::fs::readers::{
  avif::read_avif, base64::read_base64, gif::read_gif, jpeg::read_jpg, png::read_png, svg::read_svg, webp::read_webp,
};
use crate::fs::writer_options::WriterOptions;
use crate::fs::writers::{
  avif::write_avif, base64::write_base64, gif::write_gif, jpeg::write_jpg, png::write_png, svg::write_svg,
  webp::write_webp,
};
use primitives::Image;
use std::path::{Path, PathBuf};

/// A supported raster or vector image file format.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageFormat {
  /// Portable Network Graphics format. Lossless compression and widely supported.
  Png,
  /// Joint Photographic Experts Group format. Lossy compression.
  Jpeg,
  /// Graphics Interchange Format. Supports animation and transparency.
  Gif,
  /// WebP format. Supports both lossy and lossless compression.
  Webp,
  /// AV1 Image File Format. Lossy or near-lossless compression with transparency.
  Avif,
  /// Scalable Vector Graphics format. Read as a vector drawing. Written as inline `<svg>` markup that embeds the picture.
  Svg,
  /// Base64-encoded image format. Read only.
  Base64,
}

impl ImageFormat {
  /// Maps a file extension (case-insensitive, no leading dot) to a format, if supported.
  pub fn from_extension(p_extension: &str) -> Option<ImageFormat> {
    match p_extension.to_ascii_lowercase().as_str() {
      "png" => Some(Self::Png),
      "jpg" | "jpeg" => Some(Self::Jpeg),
      "gif" => Some(Self::Gif),
      "webp" => Some(Self::Webp),
      "avif" => Some(Self::Avif),
      "svg" => Some(Self::Svg),
      "base64" => Some(Self::Base64),
      _ => None,
    }
  }

  /// The format of a file, from its extension.
  pub fn from_path(p_path: impl AsRef<Path>) -> Option<ImageFormat> {
    let extension = p_path.as_ref().extension().and_then(|extension| extension.to_str())?;
    Self::from_extension(extension)
  }

  /// Whether files in this format can be read.
  pub fn can_read(&self) -> bool {
    true
  }

  /// Whether images can be written in this format. Base64 is read only.
  pub fn can_write(&self) -> bool {
    !matches!(self, ImageFormat::Base64)
  }
}

/// A reader for loading image files. Create one with [`reader`].
pub struct Reader {
  path: PathBuf,
}

/// A writer for saving image files. Create one with [`writer`].
pub struct Writer {
  path: PathBuf,
  options: Option<WriterOptions>,
}

impl Writer {
  /// Sets the writer options for the image writer.
  /// # Arguments
  /// * `p_options` - The writer options to be applied to the image writer.
  pub fn with_options(mut self, p_options: impl Into<Option<WriterOptions>>) -> Self {
    self.options = p_options.into();
    self
  }

  /// Saves the image, choosing the format from the file extension. Missing parent directories are created.
  /// # Returns
  /// * `Result<Option<String>, String>` - Ok if the image was saved successfully (with the base64 text for a base64 target,
  ///   `None` for a file), Err with an error message otherwise.
  pub fn save(self, p_image: &Image) -> Result<Option<String>, String> {
    let format =
      ImageFormat::from_path(&self.path).filter(ImageFormat::can_write).ok_or("This file type is not supported")?;
    if let Some(parent) = self.path.parent().filter(|parent| !parent.as_os_str().is_empty()) {
      std::fs::create_dir_all(parent).map_err(|e| format!("Error creating directory {}: {e}", parent.display()))?;
    }
    let path = self.path.to_string_lossy().into_owned();
    match format {
      ImageFormat::Jpeg => write_jpg(path, p_image, &self.options).map(|_| None),
      ImageFormat::Webp => write_webp(path, p_image, &self.options).map(|_| None),
      ImageFormat::Avif => write_avif(path, p_image, &self.options).map(|_| None),
      ImageFormat::Png => write_png(path, p_image, &self.options).map(|_| None),
      ImageFormat::Gif => write_gif(path, p_image, &self.options).map(|_| None),
      ImageFormat::Base64 => write_base64(p_image, ImageFormat::Webp, &self.options).map(Some),
      ImageFormat::Svg => write_svg(path, p_image, &self.options).map(Some),
    }
  }
}

impl Reader {
  /// Loads the image, choosing the decoder from the file extension.
  /// # Returns
  /// * `Result<Image, String>` - Ok with the image if it was loaded successfully, Err with an error message otherwise.
  pub fn load(self) -> Result<Image, String> {
    let path = self.path.to_string_lossy().into_owned();
    match ImageFormat::from_path(&self.path).ok_or("This file type is not supported")? {
      ImageFormat::Jpeg => read_jpg(path),
      ImageFormat::Webp => read_webp(path),
      ImageFormat::Avif => read_avif(path),
      ImageFormat::Png => read_png(path),
      ImageFormat::Gif => read_gif(path),
      ImageFormat::Svg => read_svg(path),
      ImageFormat::Base64 => read_base64(&path),
    }
  }
}

/// Creates a reader for the image file at `p_path`.
pub fn reader(p_path: impl AsRef<Path>) -> Reader {
  Reader {
    path: p_path.as_ref().to_path_buf(),
  }
}

/// Creates a writer for the image file at `p_path`.
pub fn writer(p_path: impl AsRef<Path>) -> Writer {
  Writer {
    path: p_path.as_ref().to_path_buf(),
    options: None,
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn formats_come_from_extensions() {
    assert_eq!(ImageFormat::from_path("a/b.JPG"), Some(ImageFormat::Jpeg));
    assert_eq!(ImageFormat::from_path("a/b"), None);
    assert!(ImageFormat::Svg.can_write());
    assert!(!ImageFormat::Base64.can_write());
    assert!(ImageFormat::Png.can_write());
  }

  #[test]
  fn svg_save_writes_the_file_and_returns_the_markup() {
    use primitives::Color;
    let path = std::env::temp_dir().join("abra_svg_save.svg");
    let image = Image::new_from_color(12, 9, Color::from_rgba(200, 40, 40, 255));
    let markup = writer(&path).save(&image).unwrap().expect("svg returns its markup");
    assert!(markup.starts_with("<svg"));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), markup);
    let loaded = reader(&path).load().unwrap();
    std::fs::remove_file(&path).ok();
    assert_eq!(loaded.dimensions::<u32>(), (12, 9));
  }

  #[test]
  fn avif_round_trips() {
    use primitives::Color;
    let path = std::env::temp_dir().join("abra_avif_round_trip.avif");
    let image = Image::new_from_color(64, 48, Color::from_rgba(200, 40, 40, 255));
    writer(&path).save(&image).unwrap();
    let loaded = reader(&path).load().unwrap();
    std::fs::remove_file(&path).ok();
    assert_eq!(loaded.dimensions::<u32>(), (64, 48));
    let (r, g, b) = (loaded.rgba()[0] as i32, loaded.rgba()[1] as i32, loaded.rgba()[2] as i32);
    assert!((r - 200).abs() < 12 && (g - 40).abs() < 12 && (b - 40).abs() < 12, "got {r} {g} {b}");
  }

  #[test]
  fn unsupported_files_are_errors() {
    assert!(reader("image.bmp").load().is_err());
    assert!(writer("image.base64").save(&Image::new(1, 1)).is_err());
  }
}
