import { app, areaMask, areaSpots, owning, toolKey, type AssistantTarget, type EditControl } from '@alakazam/sdk';

const TOOL_KEY = toolKey('remove-objects');
/** LaMa: slower, but cleaner on big areas and repeating patterns. The tool starts on it; a model the person picks wins. */
const PREFERRED_MODEL = 'object-removal-large';

const run = async () => {
  const image = app.editor.currentImage();
  const area = app.editor.area(TOOL_KEY);
  if (!image || !app.editor.hasHistory() || area.length === 0) return;
  const model = app.ai.ensureModel(TOOL_KEY, 'inpaint', 'Object removal', () => void run());
  if (!model) return;

  const done = await app.ai.job(
    {
      key: TOOL_KEY,
      progress: 'object-removal',
      notice: { text: 'Removing Object(s)', subText: '', detail: model.title },
      failure: 'Could not remove it',
    },
    () =>
      owning(async keep => {
        const mask = areaMask(area, image.width(), image.height(), keep);
        const answer = await app.ai.withModel(TOOL_KEY, model.id, loaded => app.ai.runGuided(loaded, image, mask));
        app.editor.replaceImage(image, keep(answer.image()));
      }),
  );
  if (!done || app.editor.currentImage() !== image) return;
  const spots = areaSpots(area, image.width(), image.height());
  app.editor.setArea(TOOL_KEY, []);
  app.history.commitRetouch({ type: 'object-removal', area, spots });
  try {
    await app.history.save();
  } catch (error) {
    app.tools.setMessage(TOOL_KEY, `Could not remove it: ${error instanceof Error ? error.message : String(error)}`);
  }
};

/** The object-removal tool entry in the Cleanup section. */
export default (): EditControl => {
  if (!app.ai.selectedModel(TOOL_KEY)) app.ai.setSelectedModel(TOOL_KEY, PREFERRED_MODEL);
  return {
    kind: 'tool',
    key: TOOL_KEY,
    panel: 'object-removal',
    label: 'Remove Objects',
    assistantTarget: {
      kind: 'mask',
      description: 'every unwanted object, thing or set of things the person wants removed',
    },
    onApply: value => {
      const target = (value as { assistantTarget?: AssistantTarget } | undefined)?.assistantTarget;
      if (target?.kind === 'mask') {
        const image = app.editor.currentImage();
        if (!image) return;
        app.editor.setArea(
          TOOL_KEY,
          target.paths.map(path => path.map(([x, y]) => [x / image.width(), y / image.height()])),
        );
      }
      return run();
    },
  };
};
