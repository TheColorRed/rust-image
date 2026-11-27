import { brightness, contrast, FilterType, PhotoFilter, photoFilter, saturation, vibrance } from '@abra/core/adjustments';
import { EditSection } from '@/src/lib/project/edit-sections';
import { owning } from '@/src/lib/native/native-handles';

// Ordered by how often people tend to reach for each mood, most popular first. Each mood is its `tool`, which runs its
// adjustments in order for the instant preview and is what the replay applies.
export const colorization: EditSection = {
  key: 'section-mood',
  label: 'Mood',
  previewThumbnails: true,
  controls: [
    {
      kind: 'action',
      key: 'action-mood-vibrant',
      label: 'Vibrant',
      examples: ['vibrant filter', 'bright punchy colors', 'lively look', 'make it pop'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(saturation(30)).applyDeferred(photo);
          keep(vibrance(30)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-warm',
      label: 'Warm',
      examples: ['warmer', 'make it feel warm', 'warm filter', 'more orange and cozy'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.WarmingLight))).withDensity(0.35)).withPreserveLuminosity(false)).applyDeferred(photo),
        ),
    },
    {
      kind: 'action',
      key: 'action-mood-golden-hour',
      label: 'Golden Hour',
      examples: ['golden hour', 'sunset light', 'make it look like the evening sun', 'golden glow'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.WarmingLight))).withDensity(0.45)).withPreserveLuminosity(false)).applyDeferred(photo);
          keep(brightness(12)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-vintage',
      label: 'Vintage',
      examples: ['vintage', 'make it look old', 'retro filter', 'like an old photograph from the seventies'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.Sepia))).withDensity(0.2)).withPreserveLuminosity(false)).applyDeferred(photo);
          keep(contrast(-10)).applyDeferred(photo);
          keep(saturation(-20)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-noir',
      label: 'Noir',
      examples: ['film noir', 'dramatic black and white', 'dark detective movie look', 'noir'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(saturation(-100)).applyDeferred(photo);
          keep(contrast(20)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-moody',
      label: 'Moody',
      examples: ['moody', 'dark and dramatic', 'gloomy feeling', 'cinematic moody look'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.CoolingLight))).withDensity(0.25)).withPreserveLuminosity(false)).applyDeferred(photo);
          keep(contrast(15)).applyDeferred(photo);
          keep(brightness(-10)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-sunny',
      label: 'Sunny',
      examples: ['sunny', 'make it look like a sunny day', 'bright summer feeling', 'cheerful light'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.WarmingLight))).withDensity(0.2)).withPreserveLuminosity(false)).applyDeferred(photo);
          keep(vibrance(20)).applyDeferred(photo);
          keep(brightness(8)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-cold',
      label: 'Cold',
      examples: ['colder', 'cool tones', 'make it feel cold', 'blue and icy'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.CoolingLight))).withDensity(0.35)).withPreserveLuminosity(false)).applyDeferred(photo),
        ),
    },
    {
      kind: 'action',
      key: 'action-mood-fade',
      label: 'Fade',
      examples: ['faded', 'washed out look', 'soft matte filter', 'lower the blacks'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(contrast(-20)).applyDeferred(photo);
          keep(saturation(-15)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-sepia',
      label: 'Sepia',
      examples: ['sepia', 'old brown photo', 'antique look', 'brown tint'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.Sepia))).withDensity(0.35)).withPreserveLuminosity(false)).applyDeferred(photo),
        ),
    },
    {
      kind: 'action',
      key: 'action-mood-dreamy',
      label: 'Dreamy',
      examples: ['dreamy', 'soft and glowing', 'ethereal look', 'like a dream'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.WarmingLight))).withDensity(0.15)).withPreserveLuminosity(false)).applyDeferred(photo);
          keep(contrast(-15)).applyDeferred(photo);
          keep(saturation(-10)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-cloudy',
      label: 'Cloudy',
      examples: ['cloudy', 'overcast day', 'gray soft light', 'muted overcast mood'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.CoolingLight))).withDensity(0.2)).withPreserveLuminosity(false)).applyDeferred(photo);
          keep(saturation(-20)).applyDeferred(photo);
          keep(brightness(-6)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-midnight',
      label: 'Midnight',
      examples: ['midnight', 'make it look like night', 'dark blue night look', 'late night mood'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.CoolingDark))).withDensity(0.4)).withPreserveLuminosity(false)).applyDeferred(photo);
          keep(brightness(-20)).applyDeferred(photo);
          keep(contrast(15)).applyDeferred(photo);
          keep(saturation(-10)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-ocean',
      label: 'Ocean',
      examples: ['ocean', 'sea blue tones', 'beachy blue look', 'aqua colors'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.Underwater))).withDensity(0.35)).withPreserveLuminosity(false)).applyDeferred(photo),
        ),
    },
    {
      kind: 'action',
      key: 'action-mood-forest',
      label: 'Forest',
      examples: ['forest', 'green woodland tones', 'nature filter', 'earthy greens'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.DeepEmerald))).withDensity(0.3)).withPreserveLuminosity(false)).applyDeferred(photo),
        ),
    },
    {
      kind: 'action',
      key: 'action-mood-frost',
      label: 'Frost',
      examples: ['frost', 'icy winter look', 'frozen pale blue', 'snowy cold mood'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.CoolingDark))).withDensity(0.3)).withPreserveLuminosity(false)).applyDeferred(photo),
        ),
    },
    {
      kind: 'action',
      key: 'action-mood-neon',
      label: 'Neon',
      examples: ['neon', 'bright neon colors', 'cyberpunk night', 'glowing pink and blue'],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.Magenta))).withDensity(0.25)).withPreserveLuminosity(false)).applyDeferred(photo),
        ),
    },
  ],
};
