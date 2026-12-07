import { Subject } from 'rxjs';
import type { PhotoHarmony } from '@/src/effects/gradient-overlay';
import type { CropAspect } from '@/src/lib/tools/crop';
import { type ActionControl, type AdjustmentValue, type EditControl, type SliderControl } from '@/src/lib/project/edit-sections';

// Fire-and-forget editor commands: UI emits them, whichever component or tool owns the behavior subscribes.

export const closeRequested = new Subject<void>();
export const closeRequested$ = closeRequested.asObservable();
export const selectControlRequested = new Subject<EditControl>();
export const selectControlRequested$ = selectControlRequested.asObservable();
/** An action with a live form is about to be applied; the preview shows it at once. */
export const actionPreviewRequested = new Subject<ActionControl>();
export const actionPreviewRequested$ = actionPreviewRequested.asObservable();
export const selectSectionRequested = new Subject<string>();
export const selectSectionRequested$ = selectSectionRequested.asObservable();
export const sliderCommitRequested = new Subject<{ control: SliderControl; value: AdjustmentValue }>();
export const sliderCommitRequested$ = sliderCommitRequested.asObservable();
/**
 * The person chose something for the gradient that needs more than saving a number: `custom` to make their own colors in the gradient
 * editor, `photo` to take the colors from the photo with a color scheme, or `area` to put the gradient only behind the people or only on
 * them (which needs the models that find them). The open gradient answers it.
 */
export const gradientChoiceRequested = new Subject<
  { kind: 'custom' } | { kind: 'photo'; scheme: PhotoHarmony } | { kind: 'area'; area: number }
>();
export const gradientChoiceRequested$ = gradientChoiceRequested.asObservable();
/** A Text card of the open stripes was tapped (the main text or the sub text): the open stripes answer by showing that text's dialog. */
export const stripeTextRequested = new Subject<'main' | 'sub'>();
export const stripeTextRequested$ = stripeTextRequested.asObservable();
/** The reset button of the open control with several sliders was pressed. */
export const sliderResetRequested = new Subject<void>();
export const sliderResetRequested$ = sliderResetRequested.asObservable();
export const undoRequested = new Subject<void>();
export const undoRequested$ = undoRequested.asObservable();
export const redoRequested = new Subject<void>();
export const redoRequested$ = redoRequested.asObservable();
export const showCheckpointRequested = new Subject<void>();
export const showCheckpointRequested$ = showCheckpointRequested.asObservable();
export const restorePreviewRequested = new Subject<void>();
export const restorePreviewRequested$ = restorePreviewRequested.asObservable();
export const blemishApplyRequested = new Subject<void>();
export const blemishApplyRequested$ = blemishApplyRequested.asObservable();
/** The crop tool's Apply button was pressed. */
export const cropApplyRequested = new Subject<void>();
export const cropApplyRequested$ = cropApplyRequested.asObservable();
/** The photo is to be cut to a shape at once ("make it square", from the assistant): the largest crop of that shape in the middle. */
export const cropShapeRequested = new Subject<CropAspect>();
export const cropShapeRequested$ = cropShapeRequested.asObservable();
/** The photo is to be cropped to this found rectangle, in current-image pixels. */
export const cropTargetRequested = new Subject<{ x: number; y: number; width: number; height: number }>();
export const cropTargetRequested$ = cropTargetRequested.asObservable();
/** The red-eye tool's Auto Removal button was pressed. */
export const redEyeAutoRequested = new Subject<void>();
export const redEyeAutoRequested$ = redEyeAutoRequested.asObservable();
