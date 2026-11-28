import { toolKey, type EditControl } from '@alakazam/sdk';
import { cutOut, edit } from './stability';

const TOOL_KEY = toolKey('remove-background');

/**
 * AI > Remove Background: Stability AI Remove Background finds what to keep, and the rest of the photo becomes see-through. Only what to
 * keep comes from the service, so the photo keeps every pixel of its own.
 */
export default (): EditControl => ({
  kind: 'tool',
  // It sends the photo to Stability AI, which costs money for every picture, so the assistant prefers a tool on the device that does the same.
  cloud: true,
  key: TOOL_KEY,
  panel: 'photo',
  label: 'Remove Background',
  photo: { hint: 'Makes everything behind the subject see-through', button: 'Remove Background' },
  // The work is returned, so a caller (the assistant running steps) can wait for the photo to be done.
  onApply: () =>
    edit(TOOL_KEY, { notice: 'Removing the background', failure: 'Could not remove the background' }, async (photo, keep) => {
      const kept = await cutOut('remove-background', photo, keep);
      const result = keep(photo.clone());
      kept.applyToImage(result);
      return result;
    }),
});
