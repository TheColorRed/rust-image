import { EditSection } from '@/src/lib/project/edit-sections';
import { FlipAxis, transform as transformImage } from '@abra/core/transform';
import { CROP_TOOL_KEY } from '@/src/lib/project/edit-sections/keys';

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
      repeatable: true,
      tool: photo => transformImage().withRotation(-90).apply(photo),
      thumb: photo => transformImage().withRotation(-90).apply(photo),
    },
    {
      kind: 'action',
      key: 'action-rotate-right',
      label: 'Rotate Right',
      examples: ['rotate right', 'turn it clockwise', 'the photo is sideways', 'turn the photo to the right'],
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
    // The crop changes the photo only when it is applied, so its thumbnail is the photo as it is.
    { kind: 'tool', key: CROP_TOOL_KEY, label: 'Crop', thumb: () => undefined, examples: ['crop', 'cut off the edges', 'make it square', 'trim the photo', 'zoom in and cut'] },
  ],
};
