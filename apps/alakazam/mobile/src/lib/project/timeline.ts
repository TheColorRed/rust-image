import type { AdjustmentValue } from '@/src/lib/project/edit-sections';
import type { ProjectRecipe } from '@/src/lib/project/project-store';
import { clamp } from '@/src/lib/utils/clamp';

/** What an entry changed: for showing the history, and to tell whether a repeat edit should replace it. */
export type TimelineChange =
  | { type: 'slider'; key: string; /** `null` when the slider was turned off. */ value: AdjustmentValue | null }
  | { type: 'action'; key: string; on: boolean; group?: string }
  | { type: 'blemish'; x: number; y: number; radius: number }
  /**
   * Objects removed by the AI model. `area` is what was circled, as rings of `[x, y]` fractions of the photo, so it holds at any size.
   * `spots` are round parts of the photo, in its pixels, that cover it, for telling which people are gone (see `replacedSpots`).
   */
  | { type: 'object-removal'; area: number[][][]; spots: Spot[] }
  /**
   * A plugin tool changed the photo's pixels (made something new where the person circled with an AI service, say). `key` is the tool's
   * control key. `area` is what was circled, when the tool works on part of the photo, and `spots` the parts it replaced, as for
   * `object-removal` (none for a tool that changes how the whole photo looks). Its picture comes from the tool, so it is kept as a checkpoint.
   */
  | { type: 'plugin-retouch'; key: string; area?: number[][][]; spots: Spot[] }
  /** A tapped eye fixed of red-eye, at this spot of the photo, in pixels. */
  | { type: 'red-eye'; x: number; y: number }
  /** Red-eye fixed on every face the models found. */
  | { type: 'red-eye-auto' }
  /** The photo cropped to this part of it. The edges are fractions of the photo, from 0 to 1, so they hold at any size. */
  | { type: 'crop'; left: number; top: number; right: number; bottom: number; turn?: number }
  /** A reusable, non-destructive recipe was merged into the current edit. */
  | { type: 'preset'; id: string }
  /** Edits made while a project was still loading, merged into its saved edits as one step. */
  | { type: 'pending' };

/**
 * One step of the edit history, in the order it was performed. `adjustments` and `appliedActions` are the edit state after
 * the step, on top of the picture the last pixel-changing step left (or the original, when there is none).
 */
export interface TimelineEntry extends ProjectRecipe {
  change: TimelineChange;
  /** A lossless project resource holding the pixels after this retouch step, so reopening never reruns an AI tool. */
  checkpointFile?: string;
  /** Steps that change pixels only: the edit state that was baked in. Afterwards the edit state starts empty on the new picture. */
  before?: ProjectRecipe;
}

/**
 * The whole history: every step, and how many of them are applied. Undo and redo only move `cursor`; a new step drops the
 * undone ones after it. Only `entries.slice(0, cursor)` is what was performed, aside from the undos.
 */
export interface Timeline {
  entries: TimelineEntry[];
  cursor: number;
  /** The edit state before the first step: what a reopened project came with, or what was left when older steps fell off the history. Undoing every step returns to it. */
  start: ProjectRecipe;
}

const emptyRecipe = (): ProjectRecipe => ({ adjustments: {}, appliedActions: [] });

export const emptyTimeline: Timeline = { entries: [], cursor: 0, start: emptyRecipe() };

/** The edit state after the first `cursor` steps, which is what the controls show and the picture is rendered from. With none applied it is `start`. */
export function recipeAt(entries: readonly TimelineEntry[], cursor: number, start: ProjectRecipe = emptyRecipe()): ProjectRecipe {
  const last = cursor > 0 ? entries[cursor - 1] : undefined;
  const recipe = last ?? start;
  return { adjustments: { ...recipe.adjustments }, appliedActions: [...recipe.appliedActions] };
}

/** The steps that change pixels, which become the base that the edits after them are rendered on. */
export type PixelChange = Extract<TimelineChange, { type: 'blemish' | 'red-eye' | 'red-eye-auto' | 'crop' | 'object-removal' | 'plugin-retouch' }>;

/** Whether a step changes pixels, as a blemish fix, a red-eye fix, or a crop does, and not just the edit state. */
export const changesPixels = (change: TimelineChange): change is PixelChange =>
  change.type === 'blemish' ||
  change.type === 'red-eye' ||
  change.type === 'red-eye-auto' ||
  change.type === 'crop' ||
  change.type === 'object-removal' ||
  change.type === 'plugin-retouch';

/** A round part of the photo, in its pixels. A brush stroke is a row of these. */
export type Spot = { x: number; y: number; radius: number };

/**
 * Where the first `cursor` steps replaced what was in the photo, so that what was there is gone (a blemish healed, a person
 * erased). It is what tells the editor that someone it found in the original is no longer in the picture. A step that only
 * changes how the photo looks (red-eye, color) replaces nothing. A new tool that removes content adds its case here.
 */
export function replacedSpots(entries: readonly TimelineEntry[], cursor: number): Spot[] {
  return entries.slice(0, cursor).flatMap(({ change }) => {
    switch (change.type) {
      case 'blemish':
        return [{ x: change.x, y: change.y, radius: change.radius }];
      case 'object-removal':
      case 'plugin-retouch':
        return change.spots;
      default:
        return [];
    }
  });
}

/** Index of the last step that changed pixels among the first `cursor` steps, or -1 when the picture is built from the original. */
export function baseIndexAt(entries: readonly TimelineEntry[], cursor: number): number {
  for (let index = Math.min(cursor, entries.length) - 1; index >= 0; index--) {
    if (changesPixels(entries[index].change)) return index;
  }
  return -1;
}

/**
 * Adds a step after the cursor, dropping the undone steps after it. With `replaceLast` it takes the place of the step just
 * before the cursor instead, which only applies when that step is the last one. Returns the new timeline and the steps it
 * dropped, so whatever they hold can be freed.
 */
export function pushEntry(
  timeline: Timeline,
  entry: TimelineEntry,
  replaceLast = false,
): { timeline: Timeline; dropped: TimelineEntry[] } {
  const replace = replaceLast && timeline.cursor > 0 && timeline.cursor === timeline.entries.length;
  const keep = replace ? timeline.cursor - 1 : timeline.cursor;
  return {
    timeline: { ...timeline, entries: [...timeline.entries.slice(0, keep), entry], cursor: keep + 1 },
    dropped: timeline.entries.slice(keep),
  };
}

/** The same timeline with the cursor moved, kept between the first step and the last. */
export function moveCursor(timeline: Timeline, cursor: number): Timeline {
  return { ...timeline, cursor: clamp(cursor, 0, timeline.entries.length) };
}

export const canUndo = (timeline: Timeline) => timeline.cursor > 0;
export const canRedo = (timeline: Timeline) => timeline.cursor < timeline.entries.length;
