import { devDebug } from '@/src/lib/log';
import { orderByToolbarUse, recordToolbarUse, toolbarUsage, toolbarUsage$, toolbarPath } from '@/src/state/toolbar-usage';
import { groupPath, findSection, type EditControl, type GroupControl, type PickerControl, type MixedControl, type SliderControl, isSliderApplied, leafControls, sliderSpecs, sliderValues } from '@/src/lib/project/edit-sections';
import { commitSlider } from '@/src/lib/editor/editor-history';
import { editorPreview } from '@/src/lib/editor/editor-preview';
import { getScrollOffset, setScrollOffset } from '@/src/lib/editor/scroll-offsets';
import { isPersonControlKey } from '@/src/state/control-traits';
import { personAdjustmentTargets } from '@/src/lib/beauty/skin-adjustments';
import { useTheme } from '@/src/lib/ui/theme';
import { selectControlRequested } from '@/src/state/commands';
import { activeSectionKey$, adjustments$, adjustments as adjustmentsState, appliedActions, appliedActions$, openGroupKey, openGroupKey$, pickerSubmenu, pickerSubmenu$ } from '@/src/state/edits';
import { controlThumbnails$ } from '@/src/state/preview';
import { VesselView } from '@vessel/react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, Text, View, type ScrollViewProps } from 'react-native';
import { useObservable } from 'react-rx';
import { createStyles, pluginIdForControls } from '@/src/components/editor/editor-panel-common';

export function ThumbnailControls() {
  const sectionKey = useObservable(activeSectionKey$, 'section-colorization');
  const appliedActions = useObservable(appliedActions$, []);
  const controlThumbnails = useObservable(controlThumbnails$, {});
  const recentToolbarUse = useObservable(toolbarUsage$, toolbarUsage.value);
  const loggedCards = useRef(new Set<string>());
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const activeSection = findSection(sectionKey);

  return (
    <ScrollView
      key={sectionKey}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.thumbnailRow}
    >
      {orderByToolbarUse(activeSection.controls, recentToolbarUse, toolbarPath(activeSection.label)).map(control => {
        const adjusted = control.kind === 'action' && !control.repeatable && appliedActions.includes(control.key);
        const thumbnail = controlThumbnails[control.key];
        const logKey = `${sectionKey}:${control.key}`;
        if (thumbnail && !loggedCards.current.has(logKey)) {
          loggedCards.current.add(logKey);
          devDebug('panel', 'card drawn by React', control.key);
        }
        return (
          <Pressable
            key={control.key}
            style={styles.thumbnailButton}
            onPress={() => {
              recordToolbarUse(toolbarPath(activeSection.label, control.label), pluginIdForControls([control]));
              selectControlRequested.next(control);
            }}
            accessibilityRole="button"
            accessibilityLabel={control.label}
            accessibilityState={{ selected: adjusted }}
          >
            <View style={[styles.thumbnailImage, adjusted && styles.thumbnailApplied]}>
              {VesselView && thumbnail ? (
                <VesselView source={thumbnail} style={styles.thumbnailCanvas} pointerEvents="none" />
              ) : (
                <Text style={styles.thumbnailPlaceholder}>{control.label}</Text>
              )}
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** The items of an open picker, shown as pictures in the row. Each tap calls that item's own `onTap`. */
export function PickerItems({ picker }: { picker: PickerControl }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const controlThumbnails = useObservable(controlThumbnails$, {});
  const adjustments = useObservable(adjustments$, adjustmentsState.value);
  const sectionKey = useObservable(activeSectionKey$, 'section-colorization');
  const [marked, setMarked] = useState<string[]>([]);
  // The item whose sub-menu is open, which is shown in place of the row. It is closed with the picker, so it is never left open behind
  // another tab or section.
  const submenu = useObservable(pickerSubmenu$, pickerSubmenu.value);
  useEffect(() => () => pickerSubmenu.next(null), []);
  // With a `commitTo`, the choice is a value saved on a slider control, so the marked item is read from there.
  const target = picker.commitTo;
  const slider = target
    ? leafControls(findSection(sectionKey).controls).find(
        (control): control is SliderControl => control.kind === 'slider' && control.key === target.slider,
      )
    : undefined;
  const saved = slider && target ? (sliderValues(slider, adjustments[slider.key])[target.index] ?? 0) : undefined;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbnailRow}>
      {(submenu?.items ?? picker.items).map(item => {
        const isMarked = slider ? item.value === saved : marked.includes(item.key);
        const thumbnail = controlThumbnails[item.key];
        return (
          <Pressable
            key={item.key}
            style={styles.thumbnailButton}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: isMarked }}
            onPress={() => {
              if (item.items) {
                pickerSubmenu.next(item);
                return;
              }
              setMarked(current =>
                picker.selection === 'one'
                  ? [item.key]
                  : current.includes(item.key)
                    ? current.filter(key => key !== item.key)
                    : [...current, item.key],
              );
              if (item.pick) {
                item.pick();
                return;
              }
              if (slider && target && item.value !== undefined) {
                const values = sliderValues(slider, adjustments[slider.key]);
                values[target.index] = item.value;
                // The live view still shows the last slider drag over the photo, which would cover the new shape.
                editorPreview.hide();
                commitSlider(slider, values);
              }
              item.onTap?.();
            }}
          >
            <View style={[styles.thumbnailImage, isMarked && styles.thumbnailApplied]}>
              {item.picture.kind === 'asset' ? (
                <Image source={item.picture.source} style={styles.thumbnailCanvas} resizeMode="contain" />
              ) : item.picture.kind === 'icon' ? (
                <View style={styles.iconCard}>
                  <item.picture.icon color={colors.textPrimary} size={24} />
                  <Text numberOfLines={1} style={styles.iconCardLabel}>
                    {item.label}
                  </Text>
                </View>
              ) : VesselView && thumbnail ? (
                <VesselView source={thumbnail} style={styles.thumbnailCanvas} pointerEvents="none" />
              ) : (
                <Text style={styles.thumbnailPlaceholder}>{item.label}</Text>
              )}
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function ChipControls() {
  const sectionKey = useObservable(activeSectionKey$, 'section-colorization');
  const appliedActions = useObservable(appliedActions$, []);
  const adjustments = useObservable(adjustments$, {});
  const recentToolbarUse = useObservable(toolbarUsage$, toolbarUsage.value);
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const groupKey = useObservable(openGroupKey$, openGroupKey.value);
  const activeSection = findSection(sectionKey);
  const path = groupKey ? groupPath(activeSection.controls, groupKey) : [];
  const group = path[path.length - 1];
  const isApplied = (control: Exclude<EditControl, GroupControl | MixedControl>) =>
    control.kind === 'action'
      ? !control.repeatable && appliedActions.includes(control.key)
      : control.kind === 'slider' &&
        (isPersonControlKey(control.key)
          ? personAdjustmentTargets(adjustments, control.key).some(target => isSliderApplied(control, target.value))
          : isSliderApplied(control, adjustments[control.key]));

  // Inside a mixed control the effect is already on, so a part is marked only when it was moved off its defaults.
  const isChanged = (control: Exclude<EditControl, GroupControl | MixedControl>) =>
    control.kind === 'slider' &&
    sliderValues(control, adjustments[control.key]).some(
      (value, index) => index < sliderSpecs(control).length && value !== sliderSpecs(control)[index].defaultValue,
    );

  if (group?.kind === 'picker') {
    return <PickerItems key={sectionKey + group.key} picker={group} />;
  }
  const rowControls = group ? group.controls : activeSection.controls;
  // A mixed control is one tool with intentionally ordered tabs (for example Bokeh's Orb 1 and Orb 2).
  const insideTool = path.some(parent => parent.kind === 'mixed');
  const parentPath = toolbarPath(activeSection.label, ...path.map(parent => parent.label));
  const shownControls = insideTool ? rowControls : orderByToolbarUse(rowControls, recentToolbarUse, parentPath);
  return (
    <RememberingScrollView
      rowKey={`chips:${sectionKey}:${group?.key ?? 'root'}`}
      key={sectionKey + (group?.key ?? '')}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chipRow}
    >
      {shownControls.map(control => {
        // A blue chip is a one-shot action that is on. Any other chip that holds changes, itself or in the controls inside it,
        // carries a blue dot instead.
        const selected = control.kind === 'action' && isApplied(control);
        const changed = !selected && leafControls([control]).some(group?.kind === 'mixed' ? isChanged : isApplied);
        return (
          <Pressable
            key={control.key}
            style={[styles.chip, selected && styles.chipApplied]}
            onPress={() => {
              recordToolbarUse(
                toolbarPath(activeSection.label, ...path.map(parent => parent.label), control.label),
                pluginIdForControls([control]),
              );
              selectControlRequested.next(control);
            }}
          >
            <Text style={[styles.chipText, selected && styles.chipTextApplied]}>{control.label}</Text>
            {changed && <View style={styles.sliderPillDot} />}
          </Pressable>
        );
      })}
    </RememberingScrollView>
  );
}

/** A horizontal editor row that keeps its own position when its content is temporarily unmounted. */
function RememberingScrollView({
  rowKey,
  onLayout,
  onScroll,
  ...props
}: ScrollViewProps & { rowKey: string }) {
  const scroll = useRef<ScrollView>(null);
  const restored = useRef(false);

  return (
    <ScrollView
      {...props}
      ref={scroll}
      onLayout={event => {
        onLayout?.(event);
        if (restored.current) return;
        requestAnimationFrame(() => {
          scroll.current?.scrollTo({ x: getScrollOffset(rowKey), animated: false });
          restored.current = true;
        });
      }}
      onScroll={event => {
        if (restored.current) setScrollOffset(rowKey, event.nativeEvent.contentOffset.x);
        onScroll?.(event);
      }}
      scrollEventThrottle={props.scrollEventThrottle ?? 16}
    />
  );
}
