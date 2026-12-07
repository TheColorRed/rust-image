//! Pictures kept on disk as shared, compressed tiles: `abra-core`'s [`TileStore`](abra_core::TileStore).
//!
//! An editor keeps a long history without holding every step's picture in memory: each step's picture goes in the store, the
//! one in memory is let go, and undoing to the step reads it back. Pictures that differ in a small part share every other tile,
//! so a step that heals a spot costs a few tiles of disk. The pixels never leave Rust: the app holds a [`StoredImage`] handle,
//! and freeing it lets go of its tiles.

use std::sync::Arc;

use abra::abra_core;

use crate::image::Image;

/// How a [`TileStore`] cuts and keeps pictures. Made by [`tile_store_options`].
#[derive(uniffi::Object)]
pub struct TileStoreOptions(abra_core::TileStoreOptions);

/// The default options: tiles 256 pixels a side, compressed with LZ4.
#[uniffi::export]
pub fn tile_store_options() -> Arc<TileStoreOptions> {
  Arc::new(TileStoreOptions(abra_core::TileStoreOptions::new()))
}

#[uniffi::export]
impl TileStoreOptions {
  /// How many pixels a side each tile is. 0 is taken as 1.
  pub fn with_tile_size(&self, size: u32) -> Arc<TileStoreOptions> {
    Arc::new(TileStoreOptions(self.0.clone().with_tile_size(size)))
  }

  /// Whether tiles are compressed with LZ4.
  pub fn with_compression(&self, compression: bool) -> Arc<TileStoreOptions> {
    Arc::new(TileStoreOptions(self.0.clone().with_compression(compression)))
  }
}

/// A scratch file that keeps pictures as shared, compressed tiles. The file is deleted when the store and every
/// [`StoredImage`] from it are freed.
#[derive(uniffi::Object)]
pub struct TileStore(abra_core::TileStore);

/// A picture kept in a [`TileStore`]. Freeing it lets go of its tiles.
#[derive(uniffi::Object)]
pub struct StoredImage(Arc<abra_core::StoredImage>);

#[uniffi::export]
impl StoredImage {
  /// The width of the picture, in pixels.
  pub fn width(&self) -> u32 {
    self.0.width()
  }

  /// The height of the picture, in pixels.
  pub fn height(&self) -> u32 {
    self.0.height()
  }
}

#[uniffi::export]
impl TileStore {
  /// A new, empty store in a scratch file at `file`, replacing one that is there. Fails when the file cannot be made.
  #[uniffi::constructor]
  pub fn create(file: String, options: Option<Arc<TileStoreOptions>>) -> Self {
    let options = options.map(|options| options.0.clone()).unwrap_or_default();
    Self(abra_core::TileStore::create(&file, options).unwrap_or_else(|error| panic!("Could not make the tile store {file}: {error}")))
  }

  /// How many different tiles the store holds.
  pub fn tile_count(&self) -> u64 {
    self.0.tile_count() as u64
  }

  /// How many bytes of the file the store's tiles use.
  pub fn bytes_used(&self) -> u64 {
    self.0.bytes_used()
  }

  /// Keeps `image` in the store and gives back the stored picture; only tiles the store does not hold yet are written.
  pub fn put(&self, image: Arc<Image>) -> Arc<StoredImage> {
    let stored = self.0.put(&image.core()).unwrap_or_else(|error| panic!("Could not store the picture: {error}"));
    Arc::new(StoredImage(Arc::new(stored)))
  }

  /// `put` on another thread, so the app keeps running while the tiles are cut, compressed and written.
  pub async fn put_async(&self, image: Arc<Image>) -> Arc<StoredImage> {
    let stored = self.0.put_async(&image.core()).await.unwrap_or_else(|error| panic!("Could not store the picture: {error}"));
    Arc::new(StoredImage(Arc::new(stored)))
  }

  /// The picture `stored` holds, read back from the store.
  pub fn get(&self, stored: Arc<StoredImage>) -> Arc<Image> {
    Arc::new(Image::from_core(self.0.get(&stored.0).unwrap_or_else(|error| panic!("Could not read the picture back: {error}"))))
  }

  /// `get` on another thread, so the app keeps running while the tiles are read and put together.
  pub async fn get_async(&self, stored: Arc<StoredImage>) -> Arc<Image> {
    let image = self.0.get_async(Arc::clone(&stored.0)).await.unwrap_or_else(|error| panic!("Could not read the picture back: {error}"));
    Arc::new(Image::from_core(image))
  }
}
