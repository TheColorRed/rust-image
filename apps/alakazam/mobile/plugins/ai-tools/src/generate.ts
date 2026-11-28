import { app, toolKey, type EditControl } from '@alakazam/sdk';
import { edit, redrawArea } from './stability';

const TOOL_KEY = toolKey('generate');

/** AI > Generate: circle part of the photo, say what to put there, and Stability AI Inpaint makes it. */
export default (): EditControl => ({
  kind: 'tool',
  // It sends the photo to Stability AI, which costs money for every picture, so the assistant prefers a tool on the device that does the same.
  cloud: true,
  key: TOOL_KEY,
  panel: 'area',
  label: 'Generate',
  area: {
    hint: { empty: 'Circle where the new thing goes', circled: 'Tap Describe it to say what to put there' },
    drawHint: {
      new: 'Circle where the new thing goes. Circling again starts over',
      add: 'Circle more to add to it',
      subtract: 'Circle to take part back out',
    },
    button: 'Describe it',
    ask: { button: 'Generate', fields: [{ kind: 'text', name: 'prompt', placeholder: 'What to put there, like "a red umbrella"' }] },
  },
  onApply: answers => {
    const { prompt } = answers as { prompt: string };
    const area = app.editor.area(TOOL_KEY);
    if (area.length === 0) return;
    // Returned, so a caller (the assistant running steps) can wait for the photo to be done.
    return edit(
      TOOL_KEY,
      { notice: 'Generating', detail: prompt, failure: 'Could not make it' },
      (photo, keep) => redrawArea('inpaint', { prompt }, photo, area, keep),
      area,
    );
  },
});
