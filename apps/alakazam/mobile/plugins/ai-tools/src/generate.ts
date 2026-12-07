import { app, toolKey, type EditControl } from '@alakazam/sdk';
import { edit, redrawArea } from './stability';

const TOOL_KEY = toolKey('generate');
/** Added to what the person typed, so what is made fits the photo instead of looking stuck on. */
const FITTING_IN = [
  'in exactly the same style and medium as the rest of the picture',
  'same direction, softness and color of light and shading',
  'shadow like the others in the scene where it touches the ground',
  'same perspective, scale, depth of field, sharpness and texture',
  'same colors and contrast as its surroundings',
  'surroundings unchanged',
].join(', ');
// No style words here (cartoon, glossy, ...): the picture may be a drawing or a painting, and what is added has to match it.
const NOT_FITTING_IN = [
  'mismatched style, mismatched lighting, pasted on, floating, shadowless, halo',
  'duplicate, extra people, extra objects, new buildings, distorted text',
].join(', ');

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
      (photo, keep) =>
        redrawArea('inpaint', { prompt: `${prompt}, ${FITTING_IN}`, negative_prompt: NOT_FITTING_IN }, photo, area, keep, { adding: true }),
      area,
    );
  },
});
