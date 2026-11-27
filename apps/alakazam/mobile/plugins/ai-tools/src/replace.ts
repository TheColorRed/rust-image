import { toolKey, type EditControl } from '@alakazam/sdk';
import { edit, redrawPhoto } from './stability';

const TOOL_KEY = toolKey('replace');

/** AI > Replace: say what to find in the photo and what to put there instead (Stability AI Search and Replace). */
export default (): EditControl => ({
  kind: 'tool',
  key: TOOL_KEY,
  panel: 'photo',
  label: 'Replace',
  photo: {
    hint: 'Say what to find in the photo and what to put there instead',
    button: 'Choose what to replace',
    ask: {
      button: 'Replace',
      fields: [
        { kind: 'text', name: 'search', label: 'Find', placeholder: 'What is in the photo now, like "the dog"' },
        { kind: 'text', name: 'prompt', label: 'Replace with', placeholder: 'What to put there, like "a golden retriever puppy"' },
      ],
    },
  },
  onApply: answers => {
    const { search, prompt } = answers as { search: string; prompt: string };
    void edit(TOOL_KEY, { notice: 'Replacing', detail: `${search} → ${prompt}`, failure: 'Could not replace it' }, (photo, keep) =>
      redrawPhoto('search-and-replace', { search_prompt: search, prompt }, photo, keep),
    );
  },
});
