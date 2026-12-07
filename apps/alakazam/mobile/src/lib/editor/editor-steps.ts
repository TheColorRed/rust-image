import { devDebug } from '@/src/lib/log';
import { personIn } from '@/src/lib/ai/analysis';
import { applyAction, applyJoint, applySlider, areaPoints, EDIT_SECTIONS, layerSheet, leafControls, isSliderApplied, scaleBetween, sliderContext, sliderDefault, sliderValues, type AdjustmentValue, type ActionControl, type EditSection, type SliderControl } from '@/src/lib/project/edit-sections';
import { withLayers, type Sheet } from '@/src/lib/beauty/layers';
import { type ProjectRecipe } from '@/src/lib/project/project-store';
import { isPersonControlKey } from '@/src/state/control-traits';
import { adjustmentKey, personAdjustmentTargets } from '@/src/lib/beauty/skin-adjustments';
import { adjustments, appliedActions } from '@/src/state/edits';
import { personSelection } from '@/src/state/person-selection';
import { editBaseImage } from '@/src/state/session';
import { AbraImage, type AbraImageLike } from '@alakazam/mobile';
import { building, release } from '@/src/lib/native/native-handles';
import { releaseFullSizePreloads } from '@/src/lib/editor/editor-preloads';

// The steps an edit is made of, in the order they run, and running them on an image.

export const findAction = (key: string): { control: ActionControl; section: EditSection } | undefined => {
  for (const section of EDIT_SECTIONS) {
    for (const control of leafControls(section.controls)) {
      if (control.kind === 'action' && control.key === key) return { control, section };
    }
  }
  return undefined;
};

/**
 * Where in the stack a step runs. The beauty fixes come first, then the makeup, which is laid on the photo as layers of its own
 * (the canvas has the photo as its `base` layer and a layer for each makeup control), then the look (the moods and the
 * adjustments), so the look covers the makeup too, then the rest (effects, blur, sharpen), and last the overlays (title bars, the
 * gradient), so nothing drawn on the photo blurs, tints or sharpens the words and shapes laid over it. Steps keep their order within a
 * stage.
 */
const stageOf = (sectionKey: string, layered: boolean): number => {
  if (layered) return 1;
  if (sectionKey === 'section-beauty') return 0;
  if (sectionKey === 'section-overlays') return 4;
  return sectionKey === 'section-colorization' || sectionKey === 'section-adjustments' ? 2 : 3;
};

/** One applied control: how to run it on an image. */
export type Step = {
  key: string;
  /** The slider's value; actions have none. */
  value?: AdjustmentValue;
  /** Where in the stack it runs: see `stageOf`. */
  stage: number;
  /** Whether it only makes the photo remember library effects for the GPU (see `SliderControl.deferred`), so it costs nothing at full size. */
  deferred: boolean;
  /** Identifies what the step does, so a rendered stack can be reused up to the first step that differs. */
  signature: string;
  run: (image: AbraImageLike, scale: number) => void;
  /** For a control that has a layer: the layer's sheet, so that the steps next to it go on one canvas. `run` does it alone. */
  sheet?: (image: AbraImageLike, scale: number) => Sheet;
};

type AppliedStepsOptions = {
  /** Leaves out applied actions of these mutually exclusive groups. */
  excludeGroups?: ReadonlySet<string>;
  /** The slider being dragged: without a `value` it is left out, and with one it is included at that value whether or not it is applied. */
  slider?: { key: string; value?: AdjustmentValue };
  /** An action about to be applied: it goes after the applied actions, where toggling it will put it. */
  pending?: ActionControl;
  /** The edit state to run. It is the live one unless a saved project's step is being replayed. */
  recipe?: ProjectRecipe;
};

/**
 * The steps of a control that can be set for one person: one for everyone, and one for each person with a value of their own. The slider
 * being dragged is left out for the person it is being dragged for.
 */
function personSteps(control: SliderControl, sectionKey: string, recipe: ProjectRecipe, slider: AppliedStepsOptions['slider']): Step[] {
  if (!control.tool && !control.layer) throw new Error(`Person control has no effect definition: ${control.key}`);
  const activeKey = adjustmentKey(control.key, personSelection.value.selectedId);
  const targets = personAdjustmentTargets(recipe.adjustments, control.key);
  // The people with a value of their own, who the layer for everyone leaves out.
  const own = targets.flatMap(target => (target.personId === null ? [] : [target.personId]));
  return targets.flatMap((target): Step[] => {
    if (slider?.key === control.key && target.key === activeKey) return [];
    if (!isSliderApplied(control, target.value)) return [];
    // The box of the person, in the pixels of the image it is run on.
    const personOn = (image: AbraImageLike) => personIn(image.width(), target.personId);
    return [
      {
        key: target.key,
        value: target.value,
        stage: stageOf(sectionKey, !!control.layer),
        deferred: false,
        signature: JSON.stringify([target.key, target.value, target.personId]),
        sheet: control.layer
          ? (image, scale) =>
              layerSheet(
                control,
                sliderValues(control, target.value),
                sliderContext(control, image, scale, { person: personOn(image), others: target.personId === null ? own : undefined }),
                target.key,
              )
          : undefined,
        // A tool is told where the person is, in the pixels of the image it is run on.
        run: (image, scale) => applySlider(control, image, target.value, scale, { person: personOn(image) }),
      },
    ];
  });
}

/** The applied controls in the order they run: one-shot actions, then sliders in section order. */
export function appliedSteps({
  excludeGroups,
  slider,
  pending,
  recipe = { adjustments: adjustments.value, appliedActions: appliedActions.value },
}: AppliedStepsOptions = {}): Step[] {
  const steps: Step[] = [];
  const keys =
    pending && (pending.repeatable || !recipe.appliedActions.includes(pending.key))
      ? [...recipe.appliedActions, pending.key]
      : recipe.appliedActions;
  for (const key of keys) {
    const found = findAction(key);
    if (!found) continue;
    const { control, section } = found;
    if (!control.tool) continue;
    // The action about to be applied replaces the others in its group, so it is never left out with them.
    if (control !== pending && control.group && excludeGroups?.has(control.group)) continue;
    steps.push({
      key,
      stage: stageOf(section.key, false),
      deferred: !!control.deferred,
      signature: JSON.stringify(['action', key]),
      run: (image, scale) => applyAction(control, image, scale),
    });
  }
  const jointsDone = new Set<string>();
  for (const section of EDIT_SECTIONS) {
    for (const control of leafControls(section.controls)) {
      if (control.kind !== 'slider') continue;
      const { joint } = control;
      if (joint) {
        // The sliders of a mixed control with one tool are one edit, made once at the first of them.
        if (jointsDone.has(joint.key)) continue;
        jointsDone.add(joint.key);
        const committedOf = (each: SliderControl) =>
          slider?.key === each.key ? slider.value : recipe.adjustments[each.key];
        const inJoint = joint.sliders.some(each => each.key === slider?.key);
        if (inJoint && slider?.value === undefined) continue;
        if (!joint.sliders.some(each => each.key === slider?.key || isSliderApplied(each, committedOf(each)))) continue;
        const values = joint.sliders.map(each => sliderValues(each, committedOf(each)));
        steps.push({
          key: control.key,
          stage: stageOf(section.key, false),
          deferred: false,
          signature: JSON.stringify([joint.key, values]),
          run: (image, scale) => applyJoint(joint, image, values, scale),
        });
        continue;
      }
      if (isPersonControlKey(control.key)) {
        steps.push(...personSteps(control, section.key, recipe, slider));
        continue;
      }
      const dragged = slider?.key === control.key;
      if (dragged && slider.value === undefined) continue;
      const committed = dragged ? slider.value : recipe.adjustments[control.key];
      const areas = control.areaKeys?.map(key => areaPoints(recipe.adjustments[key]));
      // A color with an area drawn still applies before its slider is moved.
      const hasArea = !!areas?.some(rings => (rings ?? []).some(ring => ring.length > 0));

      if (!dragged && !hasArea && !isSliderApplied(control, committed)) continue;
      const value = committed ?? sliderDefault(control);
      steps.push({
        key: control.key,
        value,
        stage: stageOf(section.key, !!control.layer),
        deferred: !!control.deferred && !control.layer,
        signature: JSON.stringify([control.key, value, areas]),
        sheet: control.layer
          ? (image, scale) => layerSheet(control, sliderValues(control, value), sliderContext(control, image, scale))
          : undefined,
        run: (image, scale) => applySlider(control, image, value, scale, { areas }),
      });
    }
  }
  // Array.sort keeps the order of steps with the same stage.
  return steps.sort((first, second) => first.stage - second.stage);
}

/** Renders a saved recipe onto a fresh copy of `base`, without touching the live edit state. The caller owns the result. */
export function renderRecipe(base: AbraImage, recipe: ProjectRecipe): AbraImage {
  try {
    return building(
      () => base.clone() as AbraImage,
      next => runSteps(next, appliedSteps({ recipe }), base),
    );
  } finally {
    // The full-size masks were only needed for this render: they are made again from the analysis (a resize) when the next one runs.
    releaseFullSizePreloads();
  }
}

/** The stable control identifiers that define a saved render-cache stack. */
export const stackSignatures = (recipe: ProjectRecipe) =>
  appliedSteps({ recipe }).map(step => step.signature);

/**
 * Runs the steps on `image`, telling each how much smaller it is than `full`, the photo they are all edits of. Runs from step
 * `from`, which must be a point where no layers are waiting. Each step is committed before the next one so the cache can keep
 * a reusable composite for every editable control, including controls that paint a layer.
 */
export function runSteps(
  image: AbraImage,
  steps: Step[],
  full: AbraImage | null,
  from = 0,
  capture?: (index: number, state: AbraImage) => void,
) {
  const scale = scaleBetween(image, full);
  // Steps with a layer wait here until a step that is not one comes (or the steps end), and then go on a canvas over the photo.
  let sheets: Sheet[] = [];
  const lay = () => {
    if (sheets.length === 0) return;
    const laid = withLayers(image, sheets);
    image.replaceWith(laid);
    // They are native images the garbage collector cannot see the size of.
    release(laid);
    sheets = [];
  };
  const timings: string[] = [];
  const timed = <T>(label: string, run: () => T): T => {
    const started = Date.now();
    const result = run();
    timings.push(`${label} ${Date.now() - started}`);
    return result;
  };
  if (from === 0) capture?.(0, image);
  for (let index = from; index < steps.length; index++) {
    const step = steps[index];
    if (step.sheet) {
      const sheet = step.sheet(image, scale);
      if (sheet.overEarlier) timed('layers', lay);
      sheets.push(sheet);
      timed('layers', lay);
      capture?.(index + 1, image);
      continue;
    }
    timed('layers', lay);
    timed(step.key, () => step.run(image, scale));
    capture?.(index + 1, image);
  }
  timed('layers', lay);
  devDebug('steps', ` ${image.width()}px:`, timings.join(', '));
}

/**
 * Whether every applied control, other than the slider if it is given, only makes the photo remember effects for the GPU. Then
 * the edit is made on the full-size photo at no cost, and that is what the editor draws; one control that needs the CPU makes
 * it a screen-size edit.
 */
export const isStackDeferred = (sliderKey?: string, pending?: ActionControl): boolean =>
  appliedSteps({
    excludeGroups: pending?.group ? new Set([pending.group]) : undefined,
    slider: sliderKey ? { key: sliderKey } : undefined,
    pending,
  }).every(step => step.deferred);

/** Whether any control other than the slider is applied, so a drag of it has to start from the stack rendered without it. */
export const hasOtherSteps = (sliderKey: string): boolean => appliedSteps({ slider: { key: sliderKey } }).length > 0;

/**
 * The steps other than the slider's, split by where the slider sits in the stack (see `stageOf`): the ones that run before it
 * and the ones that run after it.
 */
export function stepsAroundSlider(sliderKey: string) {
  const stages = EDIT_SECTIONS.flatMap(section =>
    leafControls(section.controls).flatMap(control =>
      control.kind === 'slider' && control.key === sliderKey ? [stageOf(section.key, !!control.layer)] : [],
    ),
  );
  const steps = appliedSteps({ slider: { key: sliderKey } });
  return { before: steps.filter(step => step.stage <= stages[0]), after: steps.filter(step => step.stage > stages[0]) };
}

/** Runs the steps that come after the slider in the stack on `image`, which a drag of the slider made from the steps before it. */
export function renderStepsAfterSlider(sliderKey: string, image: AbraImage) {
  const base = editBaseImage.value;
  if (base) runSteps(image, stepsAroundSlider(sliderKey).after, base);
}
