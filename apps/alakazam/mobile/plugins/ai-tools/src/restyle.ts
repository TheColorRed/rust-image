import { toolKey, type EditControl } from '@alakazam/sdk';
import { edit, redrawPhoto } from './stability';

const TOOL_KEY = toolKey('restyle');

/** AI > Restyle: redraws the photo as described, keeping where everything is (Stability AI Control Structure). */
export default (): EditControl => ({
  kind: 'tool',
  // It sends the photo to Stability AI, which costs money for every picture, so the assistant prefers a tool on the device that does the same.
  cloud: true,
  key: TOOL_KEY,
  panel: 'photo',
  label: 'Restyle',
  photo: {
    hint: 'Redraws the photo the way you describe, keeping where everything is',
    button: 'Describe the look',
    ask: { button: 'Restyle', fields: [{ kind: 'text', name: 'prompt', placeholder: 'How it should look, like "a watercolor painting"' }] },
  },
  onApply: answers => {
    const { prompt } = answers as { prompt: string };
    // Returned, so a caller (the assistant running steps) can wait for the photo to be done.
    return edit(TOOL_KEY, { notice: 'Restyling', detail: prompt, failure: 'Could not restyle it' }, (photo, keep) =>
      redrawPhoto('control-structure', { prompt }, photo, keep),
    );
  },
});
