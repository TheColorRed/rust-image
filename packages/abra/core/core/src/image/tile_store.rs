//! Pictures kept on disk instead of in memory, a tile at a time.
//!
//! A [`TileStore`] is a scratch file that holds pictures as tiles: squares of raw RGBA pixels (256 pixels a side by default),
//! each compressed with LZ4, which is fast enough that reading a tile back costs about what reading it from flash does. A
//! picture put in the store is cut into tiles, and a tile that is already in the store (the same pixels, in any picture) is
//! not written again: the picture only refers to it. So two pictures that differ in a small part (a photo before and after a
//! blemish is healed, or an object is removed) share every tile but the few that changed, and the second costs a few tiles
//! of disk, not a whole picture.
//!
//! This is how an editor keeps a long history without running out of memory, as Photoshop's scratch disk does: each step's
//! picture is put in the store, the picture in memory is let go, and undoing to the step gets it back with [`TileStore::get`].
//! A stored picture is a [`StoredImage`]; dropping it lets go of its tiles, and a tile no picture refers to any more gives its
//! space in the file to the next tile that fits. The file is deleted when the store is dropped.
//!
//! The store can be used from several threads at once. Putting a picture compresses its tiles in parallel and then holds the
//! store's lock only to file them; getting one reads its tiles without the lock, because a tile cannot be freed while a
//! [`StoredImage`] that refers to it is alive.
//!
//! ```ignore
//! let store = TileStore::create("scratch/history.tiles", TileStoreOptions::default())?;
//! let before = store.put(&photo)?;
//! heal(&mut photo);
//! let after = store.put(&photo)?; // only the healed tiles are written
//! let back = store.get(&before)?; // the photo as it was
//! ```

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use rayon::prelude::*;
use xxhash_rust::xxh3::Xxh3;

use crate::Image;
use primitives::Channels;

/// How a [`TileStore`] cuts and keeps pictures.
#[derive(Clone, Debug)]
pub struct TileStoreOptions {
  tile_size: u32,
  compression: bool,
}

impl Default for TileStoreOptions {
  /// Tiles 256 pixels a side, compressed with LZ4.
  fn default() -> Self {
    Self { tile_size: 256, compression: true }
  }
}

impl TileStoreOptions {
  /// The default options: tiles 256 pixels a side, compressed.
  pub fn new() -> Self {
    Self::default()
  }

  /// How many pixels a side each tile is. Smaller tiles share more between pictures that differ a little, and cost more
  /// tiles to look up; 256 is a good balance for photos. A size of 0 is taken as 1.
  ///
  /// - `p_size`: The side of a tile, in pixels.
  pub fn with_tile_size(mut self, p_size: u32) -> Self {
    self.tile_size = p_size.max(1);
    self
  }

  /// Whether tiles are compressed with LZ4. Compressed tiles take about half to two thirds of the disk of raw ones and cost
  /// little to read back; without it a tile is read back with no work at all.
  ///
  /// - `p_compression`: True to compress the tiles.
  pub fn with_compression(mut self, p_compression: bool) -> Self {
    self.compression = p_compression;
    self
  }

  /// The side of a tile, in pixels.
  pub fn tile_size(&self) -> u32 {
    self.tile_size
  }

  /// Whether tiles are compressed.
  pub fn compression(&self) -> bool {
    self.compression
  }
}

/// A tile's name: a 128-bit hash of its size and pixels. Two tiles with the same name hold the same pixels.
type TileName = u128;

/// Where a tile is in the file, and how many pictures refer to it.
#[derive(Clone, Copy, Debug)]
struct TileEntry {
  offset: u64,
  stored_len: u32,
  compressed: bool,
  uses: u32,
}

/// The store's index: the tiles in the file, the space let go of, and the end of the file.
#[derive(Default)]
struct Index {
  tiles: HashMap<TileName, TileEntry>,
  /// Space in the file no tile uses: its offset and length.
  free: Vec<(u64, u32)>,
  /// Where the next tile goes when no free space fits it.
  end: u64,
}

impl Index {
  /// Space for `p_len` bytes: the first free space that fits (its rest stays free), or the end of the file.
  fn allocate(&mut self, p_len: u32) -> u64 {
    if let Some(at) = self.free.iter().position(|&(_, len)| len >= p_len) {
      let (offset, len) = self.free[at];
      if len == p_len {
        self.free.swap_remove(at);
      } else {
        self.free[at] = (offset + p_len as u64, len - p_len);
      }
      return offset;
    }
    let offset = self.end;
    self.end += p_len as u64;
    offset
  }
}

/// What every handle to one store shares: the file, the index and the options.
struct Shared {
  file: File,
  path: PathBuf,
  options: TileStoreOptions,
  /// Held only to read or change the index and to write new tiles; never while calling out of the store.
  index: Mutex<Index>,
}

impl Shared {
  /// The index. A panic while it was held leaves it as it was, which is still whole, so it is used rather than giving up.
  fn index(&self) -> MutexGuard<'_, Index> {
    self.index.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
  }

  /// Lets go of one use of each of `p_names`, freeing the space of a tile no picture uses any more.
  fn release(&self, p_names: &[TileName]) {
    let mut index = self.index();
    for name in p_names {
      let Some(entry) = index.tiles.get_mut(name) else { continue };
      entry.uses -= 1;
      if entry.uses == 0 {
        let entry = index.tiles.remove(name).expect("the tile was just found");
        index.free.push((entry.offset, entry.stored_len));
      }
    }
  }
}

impl Drop for Shared {
  fn drop(&mut self) {
    // The file is scratch: nothing reads it once the store is gone. A failure (the folder was removed) is nothing to report.
    let _ = std::fs::remove_file(&self.path);
  }
}

/// Pictures kept in a scratch file as shared, compressed tiles. See the [module documentation](self).
///
/// Cloning a store gives another handle to the same file; the file is deleted when the last handle and the last
/// [`StoredImage`] are dropped.
#[derive(Clone)]
pub struct TileStore {
  shared: Arc<Shared>,
}

/// A picture kept in a [`TileStore`]: its size and the tiles it is made of. Dropping it lets go of its tiles.
pub struct StoredImage {
  width: u32,
  height: u32,
  tile_size: u32,
  tiles: Vec<TileName>,
  shared: Arc<Shared>,
}

impl StoredImage {
  /// The width of the picture, in pixels.
  pub fn width(&self) -> u32 {
    self.width
  }

  /// The height of the picture, in pixels.
  pub fn height(&self) -> u32 {
    self.height
  }
}

impl Drop for StoredImage {
  fn drop(&mut self) {
    self.shared.release(&self.tiles);
  }
}

impl std::fmt::Debug for StoredImage {
  fn fmt(&self, p_formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    p_formatter
      .debug_struct("StoredImage")
      .field("width", &self.width)
      .field("height", &self.height)
      .field("tiles", &self.tiles.len())
      .finish()
  }
}

/// A tile cut out of a picture, ready to be filed: its name and its bytes as they go in the file.
struct CutTile {
  name: TileName,
  bytes: Vec<u8>,
  compressed: bool,
}

impl TileStore {
  /// A new, empty store in a scratch file at `p_path`. An existing file there is replaced. The file is deleted when the store
  /// is dropped.
  ///
  /// - `p_path`: Where the scratch file goes. Its folder must exist.
  /// - `p_options`: How pictures are cut and kept.
  pub fn create(p_path: impl AsRef<Path>, p_options: TileStoreOptions) -> io::Result<Self> {
    let path = p_path.as_ref().to_path_buf();
    let file = OpenOptions::new().read(true).write(true).create(true).truncate(true).open(&path)?;
    Ok(Self {
      shared: Arc::new(Shared { file, path, options: p_options, index: Mutex::new(Index::default()) }),
    })
  }

  /// How the store cuts and keeps pictures.
  pub fn options(&self) -> &TileStoreOptions {
    &self.shared.options
  }

  /// How many different tiles the store holds.
  pub fn tile_count(&self) -> usize {
    self.shared.index().tiles.len()
  }

  /// How many bytes of the file the store's tiles use, without the space let go of.
  pub fn bytes_used(&self) -> u64 {
    self.shared.index().tiles.values().map(|entry| entry.stored_len as u64).sum()
  }

  /// Keeps `p_image` in the store and gives back the stored picture. Only the tiles the store does not hold yet are written.
  /// An image that is waiting to be made (see `deferred`) is made first.
  ///
  /// - `p_image`: The picture to keep. It is not changed, and can be let go of afterwards.
  pub fn put(&self, p_image: &Image) -> io::Result<StoredImage> {
    let (width, height) = p_image.dimensions::<u32>();
    let size = self.shared.options.tile_size;
    let compression = self.shared.options.compression;
    let pixels = p_image.rgba();
    let columns = width.div_ceil(size);
    let rows = height.div_ceil(size);

    // Cut, named and compressed in parallel, with no lock held.
    let cut: Vec<CutTile> = (0..rows * columns)
      .into_par_iter()
      .map(|at| {
        let (x, y) = ((at % columns) * size, (at / columns) * size);
        let (tile_width, tile_height) = (size.min(width - x), size.min(height - y));
        let mut raw = Vec::with_capacity((tile_width * tile_height * 4) as usize);
        for row in y..y + tile_height {
          let start = ((row * width + x) * 4) as usize;
          raw.extend_from_slice(&pixels[start..start + (tile_width * 4) as usize]);
        }
        let mut hasher = Xxh3::new();
        hasher.update(&tile_width.to_le_bytes());
        hasher.update(&tile_height.to_le_bytes());
        hasher.update(&raw);
        let name = hasher.digest128();
        if compression {
          CutTile { name, bytes: lz4_flex::compress(&raw), compressed: true }
        } else {
          CutTile { name, bytes: raw, compressed: false }
        }
      })
      .collect();

    let names: Vec<TileName> = cut.iter().map(|tile| tile.name).collect();
    {
      let mut index = self.shared.index();
      for tile in cut {
        if let Some(entry) = index.tiles.get_mut(&tile.name) {
          entry.uses += 1;
          continue;
        }
        let stored_len = u32::try_from(tile.bytes.len()).map_err(|_| io::Error::other("a tile is too large to store"))?;
        let offset = index.allocate(stored_len);
        if let Err(error) = write_at(&self.shared.file, &tile.bytes, offset) {
          // The tiles filed so far are let go of, so a failed put leaves the store as it was.
          index.free.push((offset, stored_len));
          drop(index);
          let filed: Vec<TileName> = names.iter().copied().take_while(|name| *name != tile.name).collect();
          self.shared.release(&filed);
          return Err(error);
        }
        index.tiles.insert(tile.name, TileEntry { offset, stored_len, compressed: tile.compressed, uses: 1 });
      }
    }
    Ok(StoredImage { width, height, tile_size: size, tiles: names, shared: Arc::clone(&self.shared) })
  }

  /// The picture `p_stored` holds, read back from the store. Its tiles are read and put together in parallel.
  ///
  /// - `p_stored`: A picture this store gave back from [`TileStore::put`].
  pub fn get(&self, p_stored: &StoredImage) -> io::Result<Image> {
    if !Arc::ptr_eq(&self.shared, &p_stored.shared) {
      return Err(io::Error::new(io::ErrorKind::InvalidInput, "the picture is kept in another store"));
    }
    let (width, height, size) = (p_stored.width, p_stored.height, p_stored.tile_size);
    let columns = width.div_ceil(size);
    // Where each tile is, read under the lock; the tiles themselves are read without it. They cannot be freed meanwhile,
    // because `p_stored` uses them.
    let entries: Vec<TileEntry> = {
      let index = self.shared.index();
      p_stored
        .tiles
        .iter()
        .map(|name| index.tiles.get(name).copied().ok_or_else(|| io::Error::other("a tile of the picture is missing")))
        .collect::<io::Result<_>>()?
    };
    let tiles: Vec<Vec<u8>> = entries
      .par_iter()
      .enumerate()
      .map(|(at, entry)| {
        let (x, y) = ((at as u32 % columns) * size, (at as u32 / columns) * size);
        let raw_len = (size.min(width - x) * size.min(height - y) * 4) as usize;
        let mut stored = vec![0u8; entry.stored_len as usize];
        read_at(&self.shared.file, &mut stored, entry.offset)?;
        if !entry.compressed {
          return Ok(stored);
        }
        lz4_flex::decompress(&stored, raw_len).map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
      })
      .collect::<io::Result<_>>()?;

    let mut pixels = vec![0u8; (width as usize) * (height as usize) * 4];
    let row_bytes = width as usize * 4;
    pixels.par_chunks_mut(row_bytes).enumerate().for_each(|(row, line)| {
      let (tile_row, inside) = (row as u32 / size, row as u32 % size);
      for column in 0..columns {
        let x = column * size;
        let tile_width = size.min(width - x) as usize;
        let tile = &tiles[(tile_row * columns + column) as usize];
        let from = inside as usize * tile_width * 4;
        line[x as usize * 4..x as usize * 4 + tile_width * 4].copy_from_slice(&tile[from..from + tile_width * 4]);
      }
    });
    Ok(Image::new_from_pixels(width, height, pixels, Channels::RGBA))
  }
}

impl TileStore {
  /// [`TileStore::put`] on another thread, so the caller keeps running while the tiles are cut, compressed and written. The
  /// image is cloned, which shares its pixels until one of the two changes.
  ///
  /// - `p_image`: The picture to keep.
  pub fn put_async(&self, p_image: &Image) -> impl std::future::Future<Output = io::Result<StoredImage>> + Send + use<> {
    let (store, image) = (self.clone(), p_image.clone());
    let (sender, receiver) = futures::channel::oneshot::channel();
    rayon::spawn(move || {
      // A caller that stopped waiting drops what was stored, which lets go of its tiles.
      let _ = sender.send(store.put(&image));
    });
    async move { receiver.await.map_err(|_| io::Error::other("storing the picture stopped before it finished"))? }
  }

  /// [`TileStore::get`] on another thread, so the caller keeps running while the tiles are read and put together.
  ///
  /// - `p_stored`: A picture this store gave back. It is shared, so it is kept until the read is done.
  pub fn get_async(&self, p_stored: Arc<StoredImage>) -> impl std::future::Future<Output = io::Result<Image>> + Send + use<> {
    let store = self.clone();
    let (sender, receiver) = futures::channel::oneshot::channel();
    rayon::spawn(move || {
      let _ = sender.send(store.get(&p_stored));
    });
    async move { receiver.await.map_err(|_| io::Error::other("reading the picture stopped before it finished"))? }
  }
}

/// Writes all of `p_bytes` at `p_offset` in `p_file`, without moving a shared cursor, so other threads can read meanwhile.
fn write_at(p_file: &File, p_bytes: &[u8], p_offset: u64) -> io::Result<()> {
  #[cfg(unix)]
  {
    use std::os::unix::fs::FileExt;
    p_file.write_all_at(p_bytes, p_offset)
  }
  #[cfg(windows)]
  {
    use std::os::windows::fs::FileExt;
    let mut done = 0;
    while done < p_bytes.len() {
      let wrote = p_file.seek_write(&p_bytes[done..], p_offset + done as u64)?;
      if wrote == 0 {
        return Err(io::Error::new(io::ErrorKind::WriteZero, "the tile could not be written"));
      }
      done += wrote;
    }
    Ok(())
  }
  #[cfg(not(any(unix, windows)))]
  {
    let _ = (p_file, p_bytes, p_offset);
    Err(io::Error::new(io::ErrorKind::Unsupported, "a tile store needs a file system"))
  }
}

/// Fills `p_bytes` from `p_offset` in `p_file`, without moving a shared cursor.
fn read_at(p_file: &File, p_bytes: &mut [u8], p_offset: u64) -> io::Result<()> {
  #[cfg(unix)]
  {
    use std::os::unix::fs::FileExt;
    p_file.read_exact_at(p_bytes, p_offset)
  }
  #[cfg(windows)]
  {
    use std::os::windows::fs::FileExt;
    let mut done = 0;
    while done < p_bytes.len() {
      let read = p_file.seek_read(&mut p_bytes[done..], p_offset + done as u64)?;
      if read == 0 {
        return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "a tile was cut short"));
      }
      done += read;
    }
    Ok(())
  }
  #[cfg(not(any(unix, windows)))]
  {
    let _ = (p_file, p_bytes, p_offset);
    Err(io::Error::new(io::ErrorKind::Unsupported, "a tile store needs a file system"))
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::sync::mpsc;
  use std::time::Duration;

  /// A scratch path for a test, in the system's temporary folder, named so tests running at once do not share one.
  fn scratch(p_name: &str) -> PathBuf {
    std::env::temp_dir().join(format!("abra-tile-store-{}-{p_name}.tiles", std::process::id()))
  }

  /// A picture whose every pixel is different, so no two tiles are alike.
  fn gradient(p_width: u32, p_height: u32) -> Image {
    let mut pixels = Vec::with_capacity((p_width * p_height * 4) as usize);
    for y in 0..p_height {
      for x in 0..p_width {
        pixels.extend_from_slice(&[(x % 251) as u8, (y % 241) as u8, ((x * 7 + y * 13) % 239) as u8, 255]);
      }
    }
    Image::new_from_pixels(p_width, p_height, pixels, Channels::RGBA)
  }

  #[test]
  fn a_picture_comes_back_as_it_went_in_whatever_its_size() {
    for compression in [true, false] {
      let store = TileStore::create(scratch(&format!("round-{compression}")), TileStoreOptions::new().with_tile_size(64).with_compression(compression)).unwrap();
      // Sizes that are and are not whole tiles, and smaller than one.
      for (width, height) in [(128, 64), (130, 70), (10, 3), (1, 1)] {
        let photo = gradient(width, height);
        let stored = store.put(&photo).unwrap();
        assert_eq!((stored.width(), stored.height()), (width, height));
        assert_eq!(store.get(&stored).unwrap().rgba(), photo.rgba(), "{width}x{height}, compression {compression}");
      }
    }
  }

  #[test]
  fn two_pictures_that_differ_in_one_place_share_every_other_tile() {
    let store = TileStore::create(scratch("share"), TileStoreOptions::new().with_tile_size(64)).unwrap();
    let before = gradient(256, 256); // 16 tiles
    let first = store.put(&before).unwrap();
    assert_eq!(store.tile_count(), 16);
    let mut after = before.clone();
    after.colors()[0] = 99; // one pixel of the first tile (its red was 0)
    let second = store.put(&after).unwrap();
    assert_eq!(store.tile_count(), 17, "only the changed tile is new");
    assert_eq!(store.get(&first).unwrap().rgba(), before.rgba());
    assert_eq!(store.get(&second).unwrap().rgba(), after.rgba());
  }

  #[test]
  fn a_dropped_picture_lets_go_of_its_tiles_and_their_space_is_used_again() {
    let store = TileStore::create(scratch("drop"), TileStoreOptions::new().with_tile_size(64).with_compression(false)).unwrap();
    let first = store.put(&gradient(128, 128)).unwrap();
    let used = store.bytes_used();
    let end = store.shared.index().end;
    drop(first);
    assert_eq!(store.tile_count(), 0);
    assert_eq!(store.bytes_used(), 0);
    // Another picture of the same size fits in the space let go of: the file does not grow.
    let second = store.put(&gradient(128, 128)).unwrap();
    assert_eq!(store.bytes_used(), used);
    assert_eq!(store.shared.index().end, end);
    drop(second);
  }

  #[test]
  fn a_tile_two_pictures_share_stays_while_either_keeps_it() {
    let store = TileStore::create(scratch("keep"), TileStoreOptions::new().with_tile_size(64)).unwrap();
    let photo = gradient(128, 128);
    let first = store.put(&photo).unwrap();
    let second = store.put(&photo).unwrap();
    assert_eq!(store.tile_count(), 4);
    drop(first);
    assert_eq!(store.tile_count(), 4, "the second still uses them");
    assert_eq!(store.get(&second).unwrap().rgba(), photo.rgba());
  }

  #[test]
  fn a_picture_is_stored_and_read_back_on_another_thread() {
    let store = TileStore::create(scratch("async"), TileStoreOptions::new().with_tile_size(32)).unwrap();
    let photo = gradient(70, 50);
    let stored = Arc::new(futures::executor::block_on(store.put_async(&photo)).unwrap());
    let back = futures::executor::block_on(store.get_async(Arc::clone(&stored))).unwrap();
    assert_eq!(back.rgba(), photo.rgba());
  }

  #[test]
  fn a_picture_from_another_store_is_refused() {
    let one = TileStore::create(scratch("one"), TileStoreOptions::default()).unwrap();
    let two = TileStore::create(scratch("two"), TileStoreOptions::default()).unwrap();
    let stored = one.put(&gradient(8, 8)).unwrap();
    assert!(two.get(&stored).is_err());
  }

  #[test]
  fn the_file_is_deleted_when_the_store_and_its_pictures_are_gone() {
    let path = scratch("delete");
    let store = TileStore::create(&path, TileStoreOptions::default()).unwrap();
    let stored = store.put(&gradient(8, 8)).unwrap();
    drop(store);
    assert!(path.exists(), "a picture still uses it");
    drop(stored);
    assert!(!path.exists());
  }

  /// Putting, getting and dropping pictures from two threads at once neither waits forever nor mixes their pixels.
  #[test]
  fn two_threads_using_one_store_at_once_do_not_wait_forever_or_mix_pictures() {
    let store = TileStore::create(scratch("threads"), TileStoreOptions::new().with_tile_size(32)).unwrap();
    let (done, finished) = mpsc::channel();
    for seed in 0..2u32 {
      let store = store.clone();
      let done = done.clone();
      std::thread::spawn(move || {
        for round in 0..20u32 {
          let mut photo = gradient(96, 64);
          photo.colors()[(seed * 4) as usize] = (round + seed) as u8;
          let stored = store.put(&photo).unwrap();
          assert_eq!(store.get(&stored).unwrap().rgba(), photo.rgba());
        }
        done.send(()).unwrap();
      });
    }
    for _ in 0..2 {
      finished.recv_timeout(Duration::from_secs(30)).expect("a thread waited forever");
    }
    assert_eq!(store.tile_count(), 0, "every picture was dropped");
  }
}

#[cfg(test)]
mod timing {
  use super::*;
  use std::time::Instant;

  /// How long a real photo takes to put and get, and how much disk a second step that heals a small spot costs. Run with
  /// `cargo test -p abra-core --release --lib tile_store::timing -- --ignored --nocapture`.
  #[test]
  #[ignore]
  fn a_real_photo_and_a_healed_copy() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../../assets/architecture/central-chambers.jpg");
    let photo = crate::fs::reader(path).load().unwrap();
    let (width, height) = photo.dimensions::<u32>();
    let store = TileStore::create(std::env::temp_dir().join("abra-tile-store-timing.tiles"), TileStoreOptions::default()).unwrap();
    let started = Instant::now();
    let first = store.put(&photo).unwrap();
    let put = started.elapsed();
    let first_bytes = store.bytes_used();
    let mut healed = photo.clone();
    // A spot about the size of a healed blemish.
    let colors = healed.colors();
    for y in 500..540usize {
      for x in 500..540usize {
        colors[(y * width as usize + x) * 4] = 0;
      }
    }
    let second = store.put(&healed).unwrap();
    let started = Instant::now();
    let back = store.get(&first).unwrap();
    let get = started.elapsed();
    assert_eq!(back.rgba(), photo.rgba());
    println!(
      "{width}x{height} ({:.1} MB raw): put {put:?}, get {get:?}, on disk {:.1} MB; the healed copy added {:.2} MB",
      (width * height * 4) as f64 / 1e6,
      first_bytes as f64 / 1e6,
      (store.bytes_used() - first_bytes) as f64 / 1e6,
    );
    drop(second);
  }
}
