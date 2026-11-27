import { devDebug } from '@/src/lib/log';
import { ColorBarPicker } from '@/src/components/editor/color-bar-picker';
import { RangeSlider } from '@/src/components/range-slider';
import { Slider } from '@/src/components/slider';
import { PersonEveryoneButton } from '@/src/components/tools/person-selection-tool';
import { GLOW_COLORS, INFRARED_COLORS, NEON_COLORS, SHADE_COLORS, TAN_COLORS, colorAlongBar, hueColors } from '@/src/lib/ui/color-bars';
import { missingModels } from '@/src/lib/ai/ai-model-availability';
import { MASK_KINDS, analysesUsedBy } from '@/src/lib/ai/ai-analyses';
import { aiModelList, aiModelList$, aiModelsRequested } from '@/src/state/ai-models';
import { aiProgress, aiProgress$ } from '@/src/state/ai-progress';
import { useSliderPreview } from '@/src/hooks/useSliderPreview';
import { findSection, isMultiSlider, type PickerControl, controlsWith, mixedParent, sliderSpecs, sliderValues, pillFormatAt, pillText, rangePillText } from '@/src/lib/project/edit-sections';
import { editorPreview } from '@/src/lib/editor/editor-preview';
import { adjustmentKey } from '@/src/lib/beauty/skin-adjustments';
import { useTheme } from '@/src/lib/ui/theme';
import { sliderCommitRequested, sliderResetRequested$ } from '@/src/state/commands';
import { activeSectionKey$, adjustments$, adjustments as adjustmentsState, historyVersion as historyVersionState, historyVersion$, isPersonControlFocused$, openSliderState, openSliderState$, areaOutlinesHidden } from '@/src/state/edits';
import { personOutlinesVisible, personSelection, personSelection$ } from '@/src/state/person-selection';
import ScanFace from 'lucide-react-native/icons/scan-face';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useObservable, useSyncObservable } from 'react-rx';
import { createStyles, useFocusedControl } from '@/src/components/editor/editor-panel-common';
import { PickerItems } from '@/src/components/editor/section-controls';

/** The colors of the bar that picks a color, by the name a control gives its `picker`. */
const barColors = {
  hue: hueColors,
  shade: () => SHADE_COLORS,
  glow: () => GLOW_COLORS,
  'skin-tan': () => TAN_COLORS,
  infrared: () => INFRARED_COLORS,
  neon: () => NEON_COLORS,
};

export function SliderEditor() {
  const control = useFocusedControl();
  // Each starts from what the subject holds now: the hook's own first value is the one given here, and a control that opens on
  // an empty one would start its sliders from the defaults and keep them.
  const adjustments = useObservable(adjustments$, adjustmentsState.value);
  const selection = useObservable(personSelection$, personSelection.value);
  const isPersonControlFocused = useObservable(isPersonControlFocused$, false);
  const historyVersion = useObservable(historyVersion$, historyVersionState.value);
  // The AI is working while the bar under the photo shows, and finding the faces again then would only start the work over.
  const aiWorking = Object.keys(useObservable(aiProgress$, aiProgress.value)).length > 0;
  const catalog = useObservable(aiModelList$, aiModelList.value);
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const onLiveChange = useSliderPreview(control?.kind === 'slider' ? control : undefined);
  // Drawn areas step aside while a slider moves and come back when it is released.
  const liveChange = (next: number[]) => {
    devDebug('touch', 'slider change', control?.key, next);
    areaOutlinesHidden.next(true);
    onLiveChange?.(next);
  };
  const preview = useSyncObservable(editorPreview.view, null);
  // The value of every slider as the user has set them, for a control with several: moving one sends all of them.
  const sliderState = useRef<{ resetKey: string; values: number[] }>({ resetKey: '', values: [] });
  // Which slider a control that shows them one at a time (`display: 'tabulated'`) has open.
  const selectedSlider = useObservable(openSliderState$, openSliderState.value);
  // Counts the times the values were set from outside the sliders (a swatch, a reset), so the sliders and the picker are made
  // again with their handles where the values are now.
  const [valueSets, setValueSets] = useState(0);
  // The picker tab of a mixed control that is open in place of the sliders, by key. It is kept with the open slider so the
  // breadcrumbs can name the tab.
  const extraKey = selectedSlider.key === control?.key ? (selectedSlider.extra ?? null) : null;
  const setExtraKey = (extra: string | null) =>
    openSliderState.next({ key: control?.key ?? '', index: selectedSlider.index, extra: extra ?? undefined });
  const sectionKey = useObservable(activeSectionKey$, 'section-colorization');
  const resetAll = useRef<() => void>(() => {});
  useEffect(() => {
    const subscription = sliderResetRequested$.subscribe(() => resetAll.current());
    return () => subscription.unsubscribe();
  }, []);

  if (control?.kind !== 'slider') {
    return null;
  }
  const targetKey = adjustmentKey(control.key, selection.selectedId);
  const specs = sliderSpecs(control);
  // A different control, person or undo state starts the sliders again from what is committed.
  const resetKey = targetKey + '-' + historyVersion;
  if (sliderState.current.resetKey !== resetKey) {
    sliderState.current = { resetKey, values: sliderValues(control, adjustments[targetKey]) };
  }
  const values = sliderState.current.values;
  const parent = mixedParent(findSection(sectionKey).controls, control.key);
  const pickers =
    parent && control.display === 'tabulated'
      ? parent.controls.filter((inner): inner is PickerControl => inner.kind === 'picker')
      : [];
  // Several sliders, or pickers beside the slider, make tabs.
  const tabulated = control.display === 'tabulated' && (specs.length > 1 || pickers.length > 0);
  const extras = tabulated ? pickers : [];
  const openExtra = extras.find(extra => extra.key === extraKey);
  // A different control starts on its first slider.
  const openSlider = openExtra
    ? -1
    : selectedSlider.key === control.key
      ? Math.min(selectedSlider.index, specs.length - 1)
      : 0;
  const committed = sliderValues(control, adjustments[targetKey]);
  /** What is committed for the control: a number for one slider, an array for several. */
  const committedValue = () => (isMultiSlider(control) ? [...values] : values[0]);

  // The reset button in the panel's top row puts every slider of the control back to its default and applies that, leaving the
  // control open. The close button beside it is the one that turns the effect off.
  resetAll.current = () => {
    specs.forEach((spec, index) => (values[index] = spec.defaultValue));
    setValueSets(sets => sets + 1);
    // The live preview still shows the last frame of a drag, so the default is drawn on it first, as a swatch does, and then committed.
    liveChange([...values]);
    sliderCommitRequested.next({ control, value: committedValue() });
  };

  const everyone = isPersonControlFocused ? <PersonEveryoneButton /> : null;

  // Finds again what the control's models found, for when the first time went wrong, redoing only what this control uses. The
  // analyses a control uses say which models they have (see `ai-analyses`), and the button is there when one of those models gives
  // masks (the catalog's `kind`), so a model added to the catalog needs nothing here. Until the catalog has been read, it is there.
  // The controls worked together with this one (the tabs of Pop Art) share its analyses, so they all show that the work is not done.
  const analyses = [
    ...new Set(controlsWith(findSection(sectionKey).controls, control.key).concat(control).flatMap(analysesUsedBy)),
  ];
  const givesMasks =
    analyses.length > 0 &&
    (catalog.length === 0 ||
      catalog.some(
        model =>
          analyses.some(analysis => analysis.roles.includes(model.id)) &&
          model.kinds.some(kind => MASK_KINDS.includes(kind)),
      ));
  const rescan = givesMasks ? (
    <Pressable
      disabled={aiWorking}
      onPress={() => {
        if (aiWorking) return;
        const regenerate = () => analyses.forEach(analysis => analysis.regenerate());
        const required = [...new Set(analyses.flatMap(analysis => analysis.required))];
        if (missingModels(required).length > 0) {
          aiModelsRequested.next({ title: control.label, roles: required, onReady: regenerate });
        } else regenerate();
      }}
      hitSlop={8}
      style={[styles.backChip, aiWorking && { opacity: 0.4 }]}
      accessibilityRole="button"
      accessibilityState={{ disabled: aiWorking }}
      accessibilityLabel="Find the face again"
    >
      <ScanFace color={colors.textPrimary} size={16} />
    </Pressable>
  ) : null;

  // The bar that picks this control's slider, when it has one in place of the plain slider.
  const barKindAt = (index: number) => {
    const picker = Array.isArray(control.picker) ? control.picker[specs[index]?.entry ?? index] : control.picker;
    return picker === 'swatches' || (picker && picker in barColors)
      ? picker
      : undefined;
  };
  // The color of the named color the committed values are at, for a control that picks only from its swatches, as `[red, green, blue]`.
  const swatchColorOf = (at: number[]) => {
    const chosen = control.swatches?.find(swatch =>
      swatch.values.every((wanted, index) => wanted === undefined || Math.abs(at[index] - wanted) < 0.005),
    );
    return chosen && [1, 3, 5].map(start => parseInt(chosen.color.slice(start, start + 2), 16));
  };
  const barKind = barKindAt(0);

  const extraTab = (extra: PickerControl) => {
    // A picker that saves its choice on this control says what is chosen on its tab, as a slider's tab says its value. The choice
    // that was never made is the first item, as the picker marks it.
    const chosen =
      extra.commitTo?.slider === control.key
        ? extra.items.find(item => item.value === (committed[extra.commitTo!.index] ?? 0))
        : undefined;
    return (
      <Pressable
        key={extra.key}
        style={[styles.sliderPill, extra.key === openExtra?.key && styles.sliderPillOpen]}
        onPress={() => setExtraKey(extra.key)}
        accessibilityRole="tab"
        accessibilityState={{ selected: extra.key === openExtra?.key }}
      >
        <Text style={[styles.sliderPillText, extra.key === openExtra?.key && styles.sliderPillTextOpen]}>
          {chosen ? `${extra.label} · ${chosen.label}` : extra.label}
        </Text>
      </Pressable>
    );
  };
  const extraAfter = (index: number) => extras.filter(extra => extra.after === index).map(extraTab);

  return (
    <View
      style={styles.sliderPanel}
      onTouchStart={() => {
        if (personSelection.value.focused) personOutlinesVisible.next(false);
      }}
    >
      <View style={styles.sliderStack}>
        {(isMultiSlider(control) || barKind) && (
          // The buttons that belong to the control get a header of their own with several sliders, so every slider looks the
          // same. A bar has no header of its own either.
          <View style={styles.sliderHeader}>
            <View style={styles.sliderHeaderSpacer} />
            {everyone}
            {rescan}
          </View>
        )}
        {tabulated && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.sliderPills}>
            {extraAfter(-1)}
            {specs.map((spec, index) => {
              // The high thumb of a range slider shares the tab of the low one.
              if (spec.range === 'high') return null;
              const high = spec.range === 'low' ? specs[index + 1] : undefined;
              // A slider with a color bar shows the color it is at, rather than a number a person cannot read as a color.
              const pickerKind = barKindAt(index);
              const pickerColor =
                pickerKind === 'swatches'
                  ? swatchColorOf(committed)
                  : pickerKind
                    ? colorAlongBar(barColors[pickerKind](), (committed[index] - spec.min) / (spec.max - spec.min))
                    : undefined;
              return (
                <Fragment key={index}>
                  <Pressable
                    style={[styles.sliderPill, index === openSlider && styles.sliderPillOpen]}
                    onPress={() => {
                      // The picker may have saved a value since the sliders last read theirs, so they read them again.
                      if (openExtra) sliderState.current.resetKey = '';
                      openSliderState.next({ key: control.key, index });
                    }}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: index === openSlider }}
                  >
                    <Text style={[styles.sliderPillText, index === openSlider && styles.sliderPillTextOpen]}>
                      {pickerKind
                        ? spec.label
                        : high
                          ? rangePillText(spec, committed[index], high, committed[index + 1])
                          : pillText(spec, committed[index], pillFormatAt(control, spec.entry))}
                    </Text>
                    {pickerColor ? (
                      <View style={[styles.sliderPillSwatch, { backgroundColor: `rgb(${pickerColor.join(', ')})` }]} />
                    ) : (
                      /* A dot marks a slider that is off its default, as the committed value has it. */
                      (committed[index] !== spec.defaultValue ||
                        (high && committed[index + 1] !== high.defaultValue)) && (
                        <View style={[styles.sliderPillDot, index === openSlider && styles.sliderPillDotOpen]} />
                      )
                    )}
                  </Pressable>
                  {extraAfter(index)}
                </Fragment>
              );
            })}
            {extras.filter(extra => extra.after === undefined).map(extraTab)}
          </ScrollView>
        )}

        {openExtra && <PickerItems key={openExtra.key} picker={openExtra} />}
        {specs.map((spec, index) =>
          spec.range === 'high' || (tabulated && index !== openSlider) ? null : spec.range === 'low' ? (
            <RangeSlider
              key={resetKey + '-' + index + '-' + valueSets}
              label={spec.label}
              min={[spec.min, specs[index + 1].min]}
              max={[spec.max, specs[index + 1].max]}
              step={[spec.step, specs[index + 1].step]}
              initialValue={[values[index], values[index + 1]]}
              resetValue={[spec.defaultValue, specs[index + 1].defaultValue]}
              valueText={spec.valueText}
              onChange={([low, high]) => {
                values[index] = low;
                values[index + 1] = high;
                liveChange([...values]);
              }}
              onTrigger={([low, high]) => {
                values[index] = low;
                values[index + 1] = high;
                sliderCommitRequested.next({ control, value: committedValue() });
              }}
            />
          ) : barKindAt(index) ? (
            <View key={resetKey + '-' + index}>
              {control.swatches && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.swatchRow}>
                  {control.swatches.map(swatch => {
                    const chosen = swatch.values.every(
                      (wanted, swatchIndex) => wanted === undefined || Math.abs(values[swatchIndex] - wanted) < 0.005,
                    );
                    return (
                      <Pressable
                        key={swatch.label}
                        style={styles.swatch}
                        accessibilityRole="button"
                        accessibilityLabel={swatch.label}
                        accessibilityState={{ selected: chosen }}
                        onPressIn={() => devDebug('touch', 'swatch press-in', control.key, swatch.label)}
                        onPress={() => {
                          devDebug('touch', 'swatch press', control.key, swatch.label);
                          swatch.values.forEach((wanted, swatchIndex) => {
                            if (wanted !== undefined) values[swatchIndex] = wanted;
                          });
                          setValueSets(sets => sets + 1);
                          // Draws the color on the live preview as a drag of the bar does, then commits it.
                          liveChange([...values]);
                          sliderCommitRequested.next({ control, value: committedValue() });
                        }}
                      >
                        <View
                          style={[styles.swatchDot, { backgroundColor: swatch.color }, chosen && styles.swatchChosen]}
                        />
                        <Text numberOfLines={2} style={[styles.swatchLabel, chosen && styles.swatchLabelChosen]}>
                          {swatch.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}
              {barKindAt(index) !== 'swatches' && (
                <View style={styles.sliderTrack}>
                  <ColorBarPicker
                    key={valueSets + '-' + historyVersion}
                    colors={barColors[barKindAt(index) as keyof typeof barColors]()}
                    value={values[index]}
                    onChange={value => {
                      values[index] = value;
                      liveChange([...values]);
                    }}
                    onRelease={value => {
                      values[index] = value;
                      sliderCommitRequested.next({ control, value: committedValue() });
                    }}
                  />
                </View>
              )}
            </View>
          ) : (
            <Slider
              key={resetKey + '-' + index + '-' + valueSets}
              // A single slider carries the buttons in its own header.
              trailing={
                !isMultiSlider(control) && index === 0 ? (
                  <>
                    {everyone}
                    {rescan}
                  </>
                ) : undefined
              }
              label={spec.label}
              min={spec.min}
              max={spec.max}
              step={spec.step}
              initialValue={values[index]}
              valueText={spec.valueText}
              resetValue={spec.defaultValue}
              triggerType="release"
              onChange={value => {
                values[index] = value;
                liveChange([...values]);
              }}
              reset
              onTrigger={value => {
                values[index] = value;
                sliderCommitRequested.next({ control, value: committedValue() });
              }}
              onReset={() => {
                values[index] = spec.defaultValue;
                // As with the reset button above: the default is drawn on the live preview too, which shows the last frame of a drag.
                liveChange([...values]);
                sliderCommitRequested.next({ control, value: committedValue() });
              }}
            />
          ),
        )}
      </View>
    </View>
  );
}
