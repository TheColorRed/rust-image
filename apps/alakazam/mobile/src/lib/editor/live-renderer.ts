import { warn } from '@/src/lib/log';
import { type ImageLike } from '@abra/core/image';
import { ImagePreview, type AbraImage } from '@alakazam/mobile';
import { BehaviorSubject } from 'rxjs';
import { release } from '@/src/lib/native/native-handles';

/** How many screen frames a hidden view waits for the GPU to draw the new image before it is shown anyway. */
const REVEAL_WAIT_FRAMES = 10;

type Open = {
  sourceKey: string;
  /** The size of the photo; only its proportions matter, for laying the view out. */
  width: number;
  height: number;
  /** The image the preview shares. It is the renderer's own copy, which `showImage` replaces; nobody else's image is changed. */
  display: AbraImage;
  preview: ImagePreview;
};

/**
 * A live preview that stays connected to its native view, so showing an effect costs the effect and not a new GPU
 * connection. The preview is a `ImagePreview` that shares an image of its own: this puts the images a tool made in it
 * (`showImage`), and Rust decides when to draw. Make one per place on screen that shows a preview; the
 * screen gives the open `view` to a `VesselView`.
 *
 * `ensure` opens a preview of an image once, and later calls with the same source key reuse it. `hide` takes it off the
 * screen without letting go of the GPU. Frames are drawn on the native view and never pass through JavaScript.
 */
export class LiveRenderer {
  private open: Open | null = null;
  private activityVersion = 0;
  /** The animation frame waiting for a drawn frame before the view is shown, if any. */
  private reveal: number | null = null;

  /** Changes whenever a new live interaction starts, so an older committed frame cannot hide it. */
  get activity(): number {
    return this.activityVersion;
  }

  /** The open preview, for a `VesselView` to show; `null` when there is none. */
  readonly view = new BehaviorSubject<ImagePreview | null>(null);

  /**
   * @param surface Receives the size of the photo while its frames are visible, and `null` while hidden. The screen shows
   * the view when it is not `null`.
   */
  constructor(readonly surface: BehaviorSubject<{ width: number; height: number } | null>) {}

  /**
   * Makes sure a preview of the image is open. The same `sourceKey` as before reuses the open preview at once; anything
   * else replaces it. `source` is only called when a new preview is needed, and `ownsSource` says whether to free its
   * image afterwards (the preview keeps its own handle on it). Returns whether a preview is open.
   */
  ensure(sourceKey: string, source: () => AbraImage | null, ownsSource = false): boolean {
    if (this.open?.sourceKey === sourceKey) return true;
    this.release();
    const image = source();
    if (!image) return false;
    try {
      // The preview shares this copy, so changing what it shows never changes the image it started from.
      const display = image.clone() as AbraImage;
      this.open = {
        sourceKey,
        width: image.width(),
        height: image.height(),
        display,
        preview: new ImagePreview(display),
      };
      this.view.next(this.open.preview);
      return true;
    } catch (error) {
      warn('live', ` could not open a preview:`, error);
      return false;
    } finally {
      if (ownsSource) release(image);
    }
  }

  /** Puts the frames on the screen without sending anything, for a control that talks to the preview itself. */
  show() {
    const open = this.open;
    if (open) this.publish(open);
  }

  /**
   * Shows an image a tool made in place of the photo, until another is shown. The caller keeps the image and should
   * destroy it afterwards: the preview keeps its own copy of what it draws.
   */
  showImage(image: ImageLike) {
    const open = this.open;
    if (!open) return;
    try {
      // A view that is hidden still holds the last frame it drew (the untouched photo, on a first drag), so showing it at once would
      // flash that frame. It is shown once the frame for this image has been drawn.
      const hidden = this.surface.value === null;
      const drawnBefore = hidden ? Number(open.preview.framesDrawn()) : 0;
      open.display.replaceWith(image as AbraImage);
      // A tool can change the shape of the photo (a rotation swaps width and height), so the size on screen follows what is drawn.
      open.width = image.width();
      open.height = image.height();
      open.preview.refresh();
      this.cancelReveal();
      if (!hidden) {
        this.publish(open);
        return;
      }
      let waited = 0;
      const wait = () => {
        this.reveal = null;
        // The cap keeps a view that never reports a frame from staying hidden.
        if (this.open !== open || (Number(open.preview.framesDrawn()) === drawnBefore && ++waited < REVEAL_WAIT_FRAMES)) {
          if (this.open === open) this.reveal = requestAnimationFrame(wait);
          return;
        }
        this.publish(open);
      };
      this.reveal = requestAnimationFrame(wait);
    } catch (error) {
      warn('live', ` could not update the preview:`, error);
    }
  }

  /**
   * Takes the frames off the screen. The preview stays open and connected for the next use, and keeps what it shows.
   * Clearing it here would redraw the untouched image into the hidden view, and the next time the view is shown it would
   * flash that image for a frame before the new effects reach it.
   */
  hide() {
    this.cancelReveal();
    this.surface.next(null);
  }

  private cancelReveal() {
    if (this.reveal !== null) cancelAnimationFrame(this.reveal);
    this.reveal = null;
  }

  /** Lets go of the preview and the GPU connection. */
  release() {
    this.cancelReveal();
    this.activityVersion++;
    const open = this.open;
    this.open = null;
    this.view.next(null);
    this.surface.next(null);
    release(open?.preview);
    release(open?.display);
  }

  private publish(open: Open) {
    this.activityVersion++;
    const current = this.surface.value;
    if (current?.width !== open.width || current.height !== open.height) {
      this.surface.next({ width: open.width, height: open.height });
    }
  }
}
