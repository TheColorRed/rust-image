import { EditSection } from '@/src/lib/project/edit-sections';
import { FlipAxis, transform as transformImage } from '@abra/core/transform';
import { CROP_TOOL_KEY } from '@/src/lib/project/edit-sections/keys';
import type { FromText } from '@/src/lib/project/edit-sections';
import { CROP_ASPECTS, type CropAspect } from '@/src/lib/tools/crop';
import { cropShapeRequested } from '@/src/state/commands';

/**
 * Turning from words, for both Rotate controls: "rotate the image 180 degrees" or "turn it left". The photo turns in quarter turns, so the
 * angle is rounded to one, and three quarter turns one way are one the other way.
 */
const rotateFromText: FromText = {
  settings: [
    { name: 'degrees', type: 'number', description: 'how far to turn the photo clockwise, in degrees; turning left (counterclockwise) is negative', min: -360, max: 360 },
  ],
  edit: read => {
    if (typeof read.degrees !== 'number') return undefined;
    const turns = (((Math.round(read.degrees / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
    if (turns === 0) return undefined;
    return { actions: turns === 3 ? ['action-rotate-left'] : Array(turns).fill('action-rotate-right') };
  },
};

/** The shapes a crop can be cut to from words: the fixed ones (not freeform, which is no shape, nor the photo's own). */
const CROP_SHAPES = CROP_ASPECTS.map(aspect => aspect.key).filter(key => key !== 'freeform' && key !== 'original');

/** Cropping from words: "make it square", "crop it to 16:9". The largest crop of that shape is cut from the middle of the photo. */
const cropFromText: FromText = {
  settings: [
    {
      name: 'shape',
      type: 'choice',
      description: 'the shape to cut the photo to, width to height: 1:1 is square, 4:3 is a usual photo, 16:9 is wide like a TV',
      options: CROP_SHAPES,
    },
  ],
  edit: read =>
    typeof read.shape === 'string' && (CROP_SHAPES as string[]).includes(read.shape)
      ? { tool: CROP_TOOL_KEY, answers: { shape: read.shape } }
      : undefined,
};

export const transform: EditSection = {
  key: 'section-transform',
  label: 'Transform',
  previewThumbnails: true,
  controls: [
    {
      kind: 'action',
      key: 'action-rotate-left',
      label: 'Rotate Left',
      examples: ['rotate left', 'turn it counterclockwise', 'turn the photo to the left'],
      fromText: rotateFromText,
      repeatable: true,
      tool: photo => transformImage().withRotation(-90).apply(photo),
      thumb: photo => transformImage().withRotation(-90).apply(photo),
    },
    {
      kind: 'action',
      key: 'action-rotate-right',
      label: 'Rotate Right',
      examples: ['rotate right', 'turn it clockwise', 'the photo is sideways', 'turn the photo to the right'],
      fromText: rotateFromText,
      repeatable: true,
      tool: photo => transformImage().withRotation(90).apply(photo),
      thumb: photo => transformImage().withRotation(90).apply(photo),
    },
    {
      kind: 'action',
      key: 'action-flip-horizontal',
      label: 'Flip Horizontal',
      examples: ['flip horizontally', 'mirror the photo', 'flip left to right', 'mirror image'],
      tool: photo => transformImage().withFlip(FlipAxis.Horizontal).apply(photo),
      thumb: photo => transformImage().withFlip(FlipAxis.Horizontal).apply(photo),
    },
    {
      kind: 'action',
      key: 'action-flip-vertical',
      label: 'Flip Vertical',
      examples: ['flip vertically', 'upside down', 'flip top to bottom'],
      tool: photo => transformImage().withFlip(FlipAxis.Vertical).apply(photo),
      thumb: photo => transformImage().withFlip(FlipAxis.Vertical).apply(photo),
    },
    // The crop changes the photo only when it is applied, so its thumbnail is the photo as it is. Its own panel (`CropControls`) applies it;
    // `onApply` is for a shape asked for in words.
    {
      kind: 'tool',
      key: CROP_TOOL_KEY,
      label: 'Crop',
      thumb: () => undefined,
      examples: ['crop', 'cut off the edges', 'make it square', 'trim the photo', 'zoom in and cut'],
      fromText: cropFromText,
      onApply: answers => cropShapeRequested.next((answers as { shape: CropAspect }).shape),
    },
  ],
};
