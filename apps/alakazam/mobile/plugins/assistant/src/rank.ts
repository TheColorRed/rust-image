/** An embedding as the bindings give it: it compares with another with `similarity`. */
export type Comparable<E> = { similarity(other: E): number };

/** How well a control matches a request: how alike the request is to the control's closest assistant phrase, from `1` down. */
export type ControlMatch<C> = { control: C; score: number };

/**
 * The controls in order of how well they match a request, best first. A control's score is its best assistant phrase's, so a control with
 * many phrases is not favored over one with few.
 *
 * - `asked`: The request's embedding.
 * - `assistantPhrases`: Each assistant phrase's embedding, with the control it belongs to. A control appears once for each phrase.
 */
export const rankControls = <C, E extends Comparable<E>>(
  asked: E,
  assistantPhrases: readonly { control: C; embedding: E }[],
): ControlMatch<C>[] => {
  const best = new Map<C, number>();
  for (const { control, embedding } of assistantPhrases) {
    const score = asked.similarity(embedding);
    if (score > (best.get(control) ?? -Infinity)) best.set(control, score);
  }
  return [...best].map(([control, score]) => ({ control, score })).sort((a, b) => b.score - a.score);
};
