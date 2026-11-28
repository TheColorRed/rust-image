import { app, toolKey, type EditControl } from '@alakazam/sdk';
import { edit, redrawArea } from './stability';

const TOOL_KEY = toolKey('erase');

/** AI > Erase: circle something and Stability AI Erase takes it away, filling the space with what is around it. */
export default (): EditControl => ({
  kind: 'tool',
  // It sends the photo to Stability AI, which costs money for every picture, so the assistant prefers a tool on the device that does the same.
  cloud: true,
  key: TOOL_KEY,
  panel: 'area',
  label: 'Erase',
  area: {
    hint: { empty: 'Circle what you want gone', circled: 'Tap Erase, or circle more' },
    drawHint: {
      new: 'Circle what you want gone. Circling again starts over',
      add: 'Circle more to erase as well',
      subtract: 'Circle to take part back out',
    },
    button: 'Erase',
  },
  onApply: () => {
    const area = app.editor.area(TOOL_KEY);
    if (area.length === 0) return;
    // Returned, so a caller (the assistant running steps) can wait for the photo to be done.
    return edit(
      TOOL_KEY,
      { notice: 'Erasing', failure: 'Could not erase it' },
      (photo, keep) => redrawArea('erase', {}, photo, area, keep),
      area,
    );
  },
});
