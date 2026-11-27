//! File system utilities.

pub(crate) mod path;
mod read_write;
mod writer_options;
/// The supported image reader formats.
pub(crate) mod readers {
  /// Support for reading AVIF images.
  pub mod avif;
  /// Support for reading Base64-encoded images.
  pub mod base64;
  /// Support for reading GIF images.
  pub mod gif;
  /// Support for reading JPEG images.
  pub mod jpeg;
  /// Support for reading PNG images.
  pub mod png;
  /// Support for reading SVG images.
  pub mod svg;
  /// Support for reading WebP images.
  pub mod webp;
}
/// The supported image writer formats.
pub(crate) mod writers {
  /// Support for writing AVIF images.
  pub mod avif;
  /// Support for writing Base64-encoded images.
  pub mod base64;
  /// Support for writing GIF images.
  pub mod gif;
  /// Support for writing JPEG images.
  pub mod jpeg;
  /// Support for writing PNG images.
  pub mod png;
  /// Support for writing SVG markup.
  pub mod svg;
  /// Support for writing WebP images.
  pub mod webp;
}
pub use read_write::{ImageFormat, reader, writer};
pub use writer_options::WriterOptions;

/// Reads an image from base64 text (plain or a `data:` URI). Every readable format is supported.
pub fn read_base64(p_data: &str) -> Result<crate::Image, String> {
  readers::base64::read_base64(p_data)
}

/// Encodes the image as base64 text in `p_format` (any writable format) without touching the file system.
pub fn write_base64(
  p_image: &crate::Image,
  p_format: ImageFormat,
  p_options: impl Into<Option<WriterOptions>>,
) -> Result<String, String> {
  writers::base64::write_base64(p_image, p_format, &p_options.into())
}

/// [`read_base64`] on another thread, so the caller keeps running while the image is decoded. Fails as `read_base64` does.
pub fn read_base64_async(p_data: impl Into<String>) -> impl std::future::Future<Output = Result<crate::Image, String>> + Send {
  let data = p_data.into();
  let (sender, receiver) = futures::channel::oneshot::channel();
  rayon::spawn(move || {
    // A caller that stopped waiting no longer needs the image.
    let _ = sender.send(read_base64(&data));
  });
  async move { receiver.await.map_err(|_| "The base64 read stopped before it finished".to_owned())? }
}

/// [`write_base64`] on another thread, so the caller keeps running while the image is encoded. The image is cloned, which
/// shares its pixels until one of the two changes. Fails as `write_base64` does.
pub fn write_base64_async(
  p_image: &crate::Image,
  p_format: ImageFormat,
  p_options: impl Into<Option<WriterOptions>>,
) -> impl std::future::Future<Output = Result<String, String>> + Send {
  let image = p_image.clone();
  let options = p_options.into();
  let (sender, receiver) = futures::channel::oneshot::channel();
  rayon::spawn(move || {
    let _ = sender.send(write_base64(&image, p_format, options));
  });
  async move { receiver.await.map_err(|_| "The base64 write stopped before it finished".to_owned())? }
}

/// Encodes the image as PNG bytes without touching the file system.
#[cfg(feature = "png")]
pub fn encode_png(p_image: &crate::Image, p_options: impl Into<Option<WriterOptions>>) -> Result<Vec<u8>, String> {
  writers::png::encode_png(p_image, &p_options.into())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn the_async_base64_calls_give_what_the_others_give() {
    let mut image = crate::Image::new(4, 3);
    image.set_pixel(1, 2, (200, 10, 50, 255));

    let written = futures::executor::block_on(write_base64_async(&image, ImageFormat::Png, None)).expect("a PNG is written");
    assert_eq!(written, write_base64(&image, ImageFormat::Png, None).unwrap());

    let read = futures::executor::block_on(read_base64_async(written.clone())).expect("the PNG reads back");
    assert_eq!(read.rgba(), read_base64(&written).unwrap().rgba());
    assert_eq!(read.rgba(), image.rgba());

    let error = futures::executor::block_on(read_base64_async("not a picture")).err().expect("bad text is an error");
    assert_eq!(error, read_base64("not a picture").err().unwrap());
  }
}
