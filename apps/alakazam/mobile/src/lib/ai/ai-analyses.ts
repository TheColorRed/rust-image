/**
 * What the AI models find for the open photo (the faces and hair, the skin and the people, the cutout of the people), and how to find each
 * again. Whatever finds one registers it where it is found, so the top bar's "Find faces and people again" button knows nothing of any
 * model: it asks every analysis to find its result again.
 *
 * Order: the editor session (`editor-session.ts`) registers the analyses when it is first imported. The editor screen imports it before it
 * shows the bar, so the list is full by then.
 */
const registered = new Map<string, () => void>();

/**
 * Registers how to find an analysis again under a name: throw away what was found (and what the project saved of it), so the controls
 * that use it find it again when they next need it. Registering the same name again (Fast Refresh) replaces it.
 */
export const registerAiAnalysis = (name: string, regenerate: () => void) => registered.set(name, regenerate);

/**
 * Finds everything again, for when the first time went wrong (a face missed, the hair cut badly). Nothing runs at once: each result is
 * found again by the controls that use it, so only what the open controls need costs anything.
 */
export const regenerateAiAnalyses = () => registered.forEach(regenerate => regenerate());
