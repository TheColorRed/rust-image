import type { EditControl } from '@/src/lib/project/edit-sections';

/**
 * Finding the control a person asks for in their own words. Every control can list `examples` (the app's own in its edit sections, a
 * plugin's in its `plugin.yml`), the `text-embedding` model turns each example and the request into an embedding, and the control with the
 * example most like the request is the one asked for. The model runs in the library; this only says which control each example belongs to
 * and orders the controls.
 */

/** An embedding as the bindings give it: the app's and the Node bindings' both compare with `similarity`. */
export type Comparable<E> = { similarity(other: E): number };

/** A control a person can find by typing: its key, the name they see and how they might ask for it. */
export type FindableControl = { key: string; label: string; examples: string[] };

/** How well a control matches a request: how alike the request is to the control's closest example, from `1` down. */
export type ControlMatch<C> = { control: C; score: number };

/**
 * Every control with examples in these sections, in their order: the sections' own controls and those inside their groups, where the
 * plugins' controls are placed too. A control inside a mixed control is a tab of it, so only the mixed control is listed.
 */
export const findableControls = (sections: readonly { controls: readonly EditControl[] }[]): FindableControl[] => {
  const found: FindableControl[] = [];
  const visit = (controls: readonly EditControl[]) => {
    for (const control of controls) {
      if (control.examples?.length) found.push({ key: control.key, label: control.label, examples: control.examples });
      if (control.kind === 'group') visit(control.controls);
    }
  };
  for (const section of sections) visit(section.controls);
  return found;
};

/**
 * The controls in order of how well they match a request, best first. A control's score is its best example's, so a control with many
 * examples is not favored over one with few.
 *
 * - `asked`: The request's embedding.
 * - `examples`: Each example's embedding, with the control it belongs to. A control appears once for each of its examples.
 */
export const rankControls = <C, E extends Comparable<E>>(
  asked: E,
  examples: readonly { control: C; embedding: E }[],
): ControlMatch<C>[] => {
  const best = new Map<C, number>();
  for (const { control, embedding } of examples) {
    const score = asked.similarity(embedding);
    if (score > (best.get(control) ?? -Infinity)) best.set(control, score);
  }
  return [...best].map(([control, score]) => ({ control, score })).sort((a, b) => b.score - a.score);
};
