import { Image } from '@abra/core/image';
import { toolKey, type EditControl } from '@alakazam/sdk';
import { edit, redrawPhoto } from './stability';

const TOOL_KEY = toolKey('style-from-photo');

/** AI > Style from a Photo: redraws this photo in the style of another one (Stability AI Style Transfer). */
export default (): EditControl => ({
  kind: 'tool',
  key: TOOL_KEY,
  panel: 'photo',
  label: 'Style from a Photo',
  photo: {
    hint: 'Pick a photo or painting whose style this photo should take on',
    button: 'Pick a style',
    ask: {
      button: 'Copy Style',
      fields: [
        { kind: 'picture', name: 'style', label: 'Style to copy' },
        { kind: 'text', name: 'prompt', label: 'Anything to add', placeholder: 'Optional, like "soft evening light"', optional: true },
      ],
    },
  },
  onApply: answers => {
    const { style, prompt } = answers as { style: string; prompt?: string };
    void edit(TOOL_KEY, { notice: 'Copying the style', failure: 'Could not copy the style' }, async (photo, keep) => {
      const look = keep(await Image.readAsync(style));
      return redrawPhoto('style-transfer', prompt ? { prompt } : {}, photo, keep, { style_image: look }, 'init_image');
    });
  },
});
