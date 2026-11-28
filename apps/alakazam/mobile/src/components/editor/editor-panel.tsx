import { devDebug } from '@/src/lib/log';
import { filter, takeUntil } from 'rxjs/operators';
import { AreaControls, AreaToolController, PhotoControls } from '@/src/components/tools/area-tool';
import { BlemishControls, BlemishToolController } from '@/src/components/tools/blemish-tool';
import { ColorAreaToolController } from '@/src/components/tools/color-area-tool';
import { CropControls, CropToolController } from '@/src/components/tools/crop-tool';
import { ObjectRemovalControls, ObjectRemovalToolController } from '@/src/components/tools/object-removal-tool';
import { RedEyeControls, RedEyeToolController } from '@/src/components/tools/red-eye-tool';
import { PersonSelectionToolController } from '@/src/components/tools/person-selection-tool';
import { missingModels } from '@/src/lib/ai/ai-model-availability';
import { aiModelsRequested } from '@/src/state/ai-models';
import { pluginControlsVersion$ } from '@/src/state/plugins';
import { orderToolbarSections, recordToolbarUse, toolbarUsage, toolbarUsage$, toolbarPath } from '@/src/state/toolbar-usage';
import { useActionPreview } from '@/src/hooks/useActionPreview';
import { BLEMISH_TOOL_KEY, CROP_TOOL_KEY, RED_EYE_TOOL_KEY, EDIT_SECTIONS, appliesOnSelect, groupPath, findSection, isMultiSlider, type EditControl, type PickerControl, leafControls, mixedParent, sliderDefault, sliderSpecs } from '@/src/lib/project/edit-sections';
import { commitSlider, redoHistory, removeSlider, toggleAction, undoHistory } from '@/src/lib/editor/editor-history';
import { editorPreview } from '@/src/lib/editor/editor-preview';
import { clearScrollOffset } from '@/src/lib/editor/scroll-offsets';
import { isPersonControlKey } from '@/src/state/control-traits';
import { adjustmentKey } from '@/src/lib/beauty/skin-adjustments';
import { useTheme } from '@/src/lib/ui/theme';
import { actionPreviewRequested, blemishApplyRequested, cropApplyRequested, redEyeAutoRequested, redoRequested, redoRequested$, selectControlRequested, selectControlRequested$, selectSectionRequested, selectSectionRequested$, sliderCommitRequested$, sliderResetRequested, undoRequested, undoRequested$ } from '@/src/state/commands';
import { activeSectionKey, activeSectionKey$, adjustments as adjustmentsState, appliedActions, focusedControlKey, focusedControlKey$, openGroupKey, openGroupKey$, openSliderState, openSliderState$, pickerSubmenu, pickerSubmenu$ } from '@/src/state/edits';
import { canRedo$, canUndo$ } from '@/src/state/history';
import { personSelection$ } from '@/src/state/person-selection';
import { replayHidden } from '@/src/state/session';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import Redo2 from 'lucide-react-native/icons/redo-2';
import RotateCcw from 'lucide-react-native/icons/rotate-ccw';
import Undo2 from 'lucide-react-native/icons/undo-2';
import X from 'lucide-react-native/icons/x';
import { useEffect, useMemo, useRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useObservable } from 'react-rx';
import { createStyles, pluginIdForControls, useFocusedControl } from '@/src/components/editor/editor-panel-common';
import { SliderEditor } from '@/src/components/editor/slider-editor';
import { ChipControls, ThumbnailControls } from '@/src/components/editor/section-controls';

/** The bottom panel: history buttons, the focused control's editor, and the section tabs. */
export function EditorPanel({
  sectionScrollOffset,
  onSectionScroll,
}: {
  sectionScrollOffset: number;
  onSectionScroll: (offset: number) => void;
}) {
  // A plugin that adds or takes away controls changes what the panel lists, so it reads them again then.
  useObservable(pluginControlsVersion$, 0);
  const recentToolbarUse = useObservable(toolbarUsage$, toolbarUsage.value);
  const activeKey = useObservable(activeSectionKey$, 'section-colorization');
  const orderedSections = useMemo(() => orderToolbarSections(EDIT_SECTIONS, recentToolbarUse), [recentToolbarUse]);
  const canUndo = useObservable(canUndo$, false);
  const canRedo = useObservable(canRedo$, false);
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const sectionsScroll = useRef<ScrollView>(null);
  const sectionsOffsetRestored = useRef(false);
  const currentSectionsOffset = useRef(sectionScrollOffset);
  const activeSection = findSection(activeKey);
  const openKey = useObservable(openGroupKey$, openGroupKey.value);
  const submenu = useObservable(pickerSubmenu$, pickerSubmenu.value);
  const groups = openKey ? groupPath(activeSection.controls, openKey) : [];
  useActionPreview();
  const focusedControl = useFocusedControl();
  const openTab = useObservable(openSliderState$, openSliderState.value);
  /** The crumb of the focused control: for the slider of a mixed control's table, the name of the tab that is open. */
  const crumbLabel = (focused: NonNullable<typeof focusedControl>) => {
    const table = mixedParent(activeSection.controls, focused.key);
    if (!table || focused.kind !== 'slider' || openTab.key !== focused.key) return focused.label;
    const extra = table.controls.find(inner => inner.kind === 'picker' && inner.key === openTab.extra);
    if (extra) return extra.label;
    const specs = sliderSpecs(focused);
    return specs[Math.min(openTab.index, specs.length - 1)]?.label ?? focused.label;
  };
  const openGroup = groups[groups.length - 1];
  /** Steps out of what is open: the focused control, back to the row it sits in, or else the open group, back to its parent. */
  const goBack = () => {
    // A sub-menu of a picker is the innermost level, so it closes first, and what it was opened from is as it was.
    if (submenu) {
      pickerSubmenu.next(null);
      return;
    }
    let remainingGroups = groups.length;
    if (focusedControl) {
      focusedControlKey.next(null);
      const table = mixedParent(activeSection.controls, focusedControl.key);
      // A table (a mixed control of only sliders and pickers) closes with its slider, back to the row it sits in. A control in a
      // row of other controls goes back to that row, which is still open.
      if (table?.controls.every(inner => inner.kind === 'slider' || inner.kind === 'picker')) {
        const path = groupPath(activeSection.controls, table.key);
        remainingGroups = Math.max(0, path.length - 1);
        openGroupKey.next(remainingGroups ? path[remainingGroups - 1].key : null);
      }
    } else {
      remainingGroups = Math.max(0, groups.length - 1);
      openGroupKey.next(remainingGroups ? groups[remainingGroups - 1].key : null);
    }
    if (remainingGroups === 0) {
      clearScrollOffset('section-tabs');
      currentSectionsOffset.current = 0;
      onSectionScroll(0);
      sectionsScroll.current?.scrollTo({ x: 0, animated: false });
    } else {
      // Some native layout updates can reset a horizontal ScrollView while the control row changes.
      // Reapply the live offset after React has committed the back-navigation state.
      requestAnimationFrame(() => {
        sectionsScroll.current?.scrollTo({ x: currentSectionsOffset.current, animated: false });
      });
    }
  };
  /** Turns off what is open: the focused slider, or every slider of the open mixed control. Undefined when neither is open. */
  const clearOpen =
    focusedControl?.kind === 'slider'
      ? () => {
          editorPreview.hide();
          removeSlider(focusedControl);
          goBack();
        }
      : !focusedControl && openGroup?.kind === 'mixed'
        ? () => {
            editorPreview.hide();
            leafControls([openGroup]).forEach(control => control.kind === 'slider' && removeSlider(control));
            goBack();
          }
        : undefined;
  /**
   * Puts every slider of the open mixed control back to its default and leaves the effect on, as the reset button beside a multi-slider
   * control's close button does for its own sliders. Undefined unless the row of tabs of a mixed control is what is open.
   */
  const resetOpen =
    !focusedControl && openGroup?.kind === 'mixed'
      ? () => leafControls([openGroup]).forEach(control => control.kind === 'slider' && commitSlider(control, sliderDefault(control)))
      : undefined;
  useEffect(() => {
    const subscriptions = [
      // The live view keeps showing the last tool's result over the photo, so going back or forward has to take that off too.
      undoRequested$.subscribe(() => {
        editorPreview.hide();
        undoHistory();
      }),
      redoRequested$.subscribe(() => {
        editorPreview.hide();
        redoHistory();
      }),
      // Picking a section closes any open slider, including when it is the section already showing, so its controls come back.
      selectSectionRequested$.subscribe(key => {
        focusedControlKey.next(null);
        openGroupKey.next(null);
        activeSectionKey.next(key);
      }),
      // Opening a tool opens its first color, or its first picker tab when it has one before the sliders (`after: -1`); leaving it
      // (back, commit, or a section switch) closes it.
      focusedControlKey$.subscribe(key => {
        const first = key
          ? mixedParent(findSection(activeSectionKey.value).controls, key)?.controls.find(
              (inner): inner is PickerControl => inner.kind === 'picker' && inner.after === -1,
            )
          : undefined;
        openSliderState.next({ key: key ?? '', index: 0, extra: first?.key });
      }),
      selectControlRequested$.subscribe(control => {
        // A mixed control with one tool applies with all its sliders at their defaults as soon as it is opened.
        if (control.kind === 'mixed' && control.tool) {
          for (const inner of leafControls([control])) {
            if (inner.kind === 'slider' && appliesOnSelect(inner) && adjustmentsState.value[inner.key] === undefined) {
              commitSlider(inner, sliderDefault(inner));
            }
          }
        }
        if (control.kind === 'action') {
          if (control.tool) {
            // Applying previews at once; removing has nothing to preview, but the same short replay needs no spinner either.
            replayHidden.next(true);
            if (control.repeatable || !appliedActions.value.includes(control.key)) actionPreviewRequested.next(control);
            // The live view is still showing the tool's result over the photo, so taking the tool off has to take that off too.
            else editorPreview.hide();
          }
          toggleAction(control);
        } else if (
          control.kind === 'mixed' &&
          control.controls[0]?.kind === 'slider' &&
          control.controls.every(inner => inner.kind === 'slider' || inner.kind === 'picker')
        ) {
          // Opens on its first slider, whose tabs the other controls of the mixed control join.
          openGroupKey.next(control.key);
          selectControlRequested.next(control.controls[0]);
        } else if (control.kind === 'group' || control.kind === 'mixed' || control.kind === 'picker') {
          openGroupKey.next(control.key);
        } else if (control.kind === 'slider' && control.needsModels && missingModels(control.needsModels.roles).length > 0) {
          // Finding the lips needs the face models, and the hair the hair model; opening the slider without them would do nothing.
          aiModelsRequested.next({
            title: control.needsModels.title,
            roles: control.needsModels.roles,
            onReady: () => selectControlRequested.next(control),
          });
        } else {
          focusedControlKey.next(control.key);
          if (
            control.kind === 'slider' &&
            appliesOnSelect(control) &&
            adjustmentsState.value[control.key] === undefined
          ) {
            if (!isPersonControlKey(control.key)) {
              commitSlider(control, sliderDefault(control));
            } else {
              // A control for a person starts once it is known who it is for. The people are found a moment after it opens: with
              // one (or none), the starting look goes on everyone, as before; with several, nothing goes on until a person is
              // tapped, and then it goes on that person only.
              personSelection$
                .pipe(
                  filter(state => state.focused && !state.loading),
                  takeUntil(focusedControlKey$.pipe(filter(focused => focused !== control.key))),
                )
                .subscribe(state => {
                  if (state.people.length > 1 && state.selectedId === null) return;
                  if (adjustmentsState.value[adjustmentKey(control.key, state.selectedId)] === undefined) {
                    commitSlider(control, sliderDefault(control));
                  }
                });
            }
          }
        }
      }),
      sliderCommitRequested$.subscribe(({ control, value }) => commitSlider(control, value)),
    ];
    return () => subscriptions.forEach(subscription => subscription.unsubscribe());
  }, [onSectionScroll]);

  return (
    <View
      style={[styles.panel, { paddingBottom: 12 }]}
      onLayout={event => devDebug('panel', 'height', event.nativeEvent.layout.height)}
    >
      <BlemishToolController />
      <RedEyeToolController />
      <ObjectRemovalToolController />
      <AreaToolController />
      <ColorAreaToolController />
      <PersonSelectionToolController />
      <CropToolController />
      <View style={styles.history}>
        <View style={styles.breadcrumbs}>
          {(focusedControl || openGroup) && (
            <Pressable onPress={goBack} hitSlop={8} style={[styles.backChip, styles.backGap]} accessibilityLabel="Back">
              <ChevronLeft color={colors.textPrimary} size={18} />
            </Pressable>
          )}
          {[
            { key: null, label: activeSection.label, open: null },
            ...groups.map(group => ({ key: group.key, label: group.label, open: group.key })),
            // The tabs of a mixed control's table are named by the open one, as `Orb 1 › Color`.
            ...(focusedControl
              ? [{ key: focusedControl.key, label: crumbLabel(focusedControl), open: undefined }]
              : []),
            ...(submenu ? [{ key: `submenu-${submenu.key}`, label: submenu.label, open: undefined }] : []),
          ].map((crumb, index, all) => (
            <Pressable
              key={crumb.key ?? 'section'}
              onPress={() => {
                if (crumb.open === undefined) return;
                // A crumb is a level above the open control, so the control closes with the jump.
                focusedControlKey.next(null);
                openGroupKey.next(crumb.open);
              }}
              hitSlop={8}
              style={styles.crumbItem}
            >
              <Text numberOfLines={1} style={index === all.length - 1 ? styles.crumbCurrent : styles.crumb}>
                {index > 0 ? '› ' : ''}
                {crumb.label}
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.historyButtons}>
          <Pressable style={styles.historyButton} onPress={() => undoRequested.next()} disabled={!canUndo} hitSlop={8}>
            <Undo2 color={canUndo ? colors.textPrimary : colors.textTertiary} size={20} />
          </Pressable>
          <Pressable style={styles.historyButton} onPress={() => redoRequested.next()} disabled={!canRedo} hitSlop={8}>
            <Redo2 color={canRedo ? colors.textPrimary : colors.textTertiary} size={20} />
          </Pressable>
        </View>
        {/* Always there, even empty, so it keeps its share of the row and undo and redo stay in the middle. */}
        <View style={styles.clearButtons}>
        {clearOpen && (
          <>
            {resetOpen && (
              <Pressable
                onPress={resetOpen}
                hitSlop={8}
                style={styles.backChip}
                accessibilityRole="button"
                accessibilityLabel={`Reset ${openGroup?.label}`}
              >
                <RotateCcw color={colors.textPrimary} size={16} />
              </Pressable>
            )}
            {focusedControl?.kind === 'slider' && isMultiSlider(focusedControl) && (
              <Pressable
                onPress={() => sliderResetRequested.next()}
                hitSlop={8}
                style={styles.backChip}
                accessibilityRole="button"
                accessibilityLabel={`Reset ${focusedControl.label}`}
              >
                <RotateCcw color={colors.textPrimary} size={16} />
              </Pressable>
            )}
            <Pressable
              onPress={clearOpen}
              hitSlop={8}
              style={styles.backChip}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${focusedControl?.label ?? openGroup?.label}`}
            >
              <X color={colors.textPrimary} size={16} />
            </Pressable>
          </>
        )}
        </View>
      </View>
      <View
        onLayout={event => devDebug('panel', 'controls height', event.nativeEvent.layout.height)}
        style={[
          styles.controls,
          focusedControl?.kind === 'slider'
            ? styles.sliderControls
            : activeSection.previewThumbnails && !focusedControl
              ? styles.thumbnailControls
              : styles.fixedControls,
        ]}
      >
        <PanelControls focusedControl={focusedControl} thumbnails={!!activeSection.previewThumbnails && !openKey} />
      </View>
      <ScrollView
        ref={sectionsScroll}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.sections}
        onLayout={() => {
          if (sectionsOffsetRestored.current) return;
          sectionsOffsetRestored.current = true;
          currentSectionsOffset.current = sectionScrollOffset;
          sectionsScroll.current?.scrollTo({ x: currentSectionsOffset.current, animated: false });
        }}
        onScroll={event => {
          if (!sectionsOffsetRestored.current) return;
          const offset = event.nativeEvent.contentOffset.x;
          currentSectionsOffset.current = offset;
          onSectionScroll(offset);
        }}
        scrollEventThrottle={16}
      >
        {orderedSections.map(section => (
          <Pressable
            key={section.key}
            style={[styles.sectionTab, section.key === activeKey && styles.sectionTabActive]}
            onPressIn={() => devDebug('touch', 'section press-in', section.key)}
            onPress={() => {
              devDebug('touch', 'section press', section.key);
              recordToolbarUse(toolbarPath(section.label), pluginIdForControls(section.controls));
              selectSectionRequested.next(section.key);
            }}
          >
            <Text style={[styles.sectionText, section.key === activeKey && styles.sectionTextActive]}>
              {section.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

/** The controls under the photo: the open tool's, the open slider's, or the section's list as cards or chips. */
function PanelControls({ focusedControl, thumbnails }: { focusedControl: EditControl | undefined; thumbnails: boolean }) {
  if (focusedControl?.kind === 'tool') {
    if (focusedControl.key === BLEMISH_TOOL_KEY) return <BlemishControls onApply={() => blemishApplyRequested.next()} />;
    if (focusedControl.key === RED_EYE_TOOL_KEY) return <RedEyeControls onAuto={() => redEyeAutoRequested.next()} />;
    if (focusedControl.panel === 'object-removal') return <ObjectRemovalControls onRemove={() => focusedControl.onApply?.()} />;
    if (focusedControl.panel === 'area') return <AreaControls key={focusedControl.key} control={focusedControl} />;
    if (focusedControl.panel === 'photo') return <PhotoControls key={focusedControl.key} control={focusedControl} />;
    if (focusedControl.key === CROP_TOOL_KEY) return <CropControls onApply={() => cropApplyRequested.next()} />;
  }
  if (focusedControl?.kind === 'slider') return <SliderEditor />;
  return thumbnails ? <ThumbnailControls /> : <ChipControls />;
}
