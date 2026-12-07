/** The output dimensions of edits that change the photo's pixel dimensions, without rendering another full-size image. */
export const editedImageSize = (
  base: { width: number; height: number },
  adjustments: Record<string, number | number[]>,
  actions: string[],
) => {
  let { width, height } = base;
  const turns = actions.reduce(
    (total, action) =>
      total + (action === 'action-rotate-right' ? 1 : action === 'action-rotate-left' ? -1 : 0),
    0,
  );
  if (Math.abs(turns) % 2 === 1) [width, height] = [height, width];
  const savedScale = adjustments['action-scale'];
  const scale = typeof savedScale === 'number' ? savedScale / 100 : 1;
  return {
    width: Math.max(1, Math.trunc(width * scale)),
    height: Math.max(1, Math.trunc(height * scale)),
  };
};
