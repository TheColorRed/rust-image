import { toolKey, type EditControl } from '@alakazam/sdk';
import { edit, redrawPhoto } from './stability';

const TOOL_KEY = toolKey('sketch-to-picture');

/** AI > Sketch to Picture: treats the photo as a drawing and makes a finished picture of it as described (Stability AI Control Sketch). */
export default (): EditControl => ({
  kind: 'tool',
  // It sends the photo to Stability AI, which costs money for every picture, so the assistant prefers a tool on the device that does the same.
  cloud: true,
  key: TOOL_KEY,
  panel: 'photo',
  label: 'Sketch to Picture',
  photo: {
    hint: 'Open a drawing or sketch, then say what it shows',
    button: 'Describe the picture',
    ask: {
      button: 'Make Picture',
      fields: [{ kind: 'text', name: 'prompt', placeholder: 'What the drawing shows, like "a castle on a hill at sunset"' }],
    },
  },
  onApply: answers => {
    const { prompt } = answers as { prompt: string };
    // Returned, so a caller (the assistant running steps) can wait for the photo to be done.
    return edit(TOOL_KEY, { notice: 'Making the picture', detail: prompt, failure: 'Could not make the picture' }, (photo, keep) =>
      redrawPhoto('control-sketch', { prompt }, photo, keep),
    );
  },
});
