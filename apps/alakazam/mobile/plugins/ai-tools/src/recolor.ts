import { toolKey, type EditControl } from '@alakazam/sdk';
import { edit, redrawPhoto } from './stability';

const TOOL_KEY = toolKey('recolor');

/** AI > Recolor: say what to find in the photo and its new color (Stability AI Search and Recolor). */
export default (): EditControl => ({
  kind: 'tool',
  key: TOOL_KEY,
  panel: 'photo',
  label: 'Recolor',
  photo: {
    hint: 'Say what to find in the photo and what color it should be',
    button: 'Choose what to recolor',
    ask: {
      button: 'Recolor',
      fields: [
        { kind: 'text', name: 'select', label: 'Find', placeholder: 'What to change, like "the car"' },
        { kind: 'text', name: 'prompt', label: 'New color', placeholder: 'Its new color, like "bright red"' },
      ],
    },
  },
  onApply: answers => {
    const { select, prompt } = answers as { select: string; prompt: string };
    // The service draws what `prompt` describes where `select` was found, so the prompt names the thing as well as its color.
    void edit(TOOL_KEY, { notice: 'Recoloring', detail: `${select} → ${prompt}`, failure: 'Could not recolor it' }, (photo, keep) =>
      redrawPhoto('search-and-recolor', { select_prompt: select, prompt: `${select}, ${prompt}` }, photo, keep),
    );
  },
});
