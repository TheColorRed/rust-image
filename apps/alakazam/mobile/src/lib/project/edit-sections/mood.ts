import {
  brightness,
  contrast,
  FilterType,
  PhotoFilter,
  photoFilter,
  saturation,
  vibrance,
} from '@abra/core/adjustments';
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
      assistantPhrases: [
        'vibrant filter',
        'bright punchy colors',
        'lively look',
        'make it pop',
        'make it pop off',
        'insta filter',
        'make the photo bright and lively',
        'give it a bold cheerful color look',
        'make the colors energetic',
      ],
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
      assistantPhrases: [
        'warmer',
        'make it feel warm',
        'warm filter',
        'more orange and cozy',
        'warm aesthetic',
        'cozy vibes',
        'add warm cozy light',
        'make the picture more yellow and orange',
        'give it an autumn mood',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(
            keep(
              keep(photoFilter(PhotoFilter.Preset.new(FilterType.WarmingLight))).withDensity(0.35),
            ).withPreserveLuminosity(false),
          ).applyDeferred(photo),
        ),
    },
    {
      kind: 'action',
      key: 'action-mood-golden-hour',
      label: 'Golden Hour',
      assistantPhrases: [
        'golden hour',
        'sunset light',
        'make it look like the evening sun',
        'golden glow',
        'golden hour glow',
        'magic hour lighting',
        'make it look like the sun is setting',
        'add warm late afternoon light',
        'give the photo a golden sunset mood',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(
            keep(
              keep(photoFilter(PhotoFilter.Preset.new(FilterType.WarmingLight))).withDensity(0.45),
            ).withPreserveLuminosity(false),
          ).applyDeferred(photo);
          keep(brightness(12)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-vintage',
      label: 'Vintage',
      assistantPhrases: [
        'vintage',
        'make it look old',
        'retro filter',
        'like an old photograph from the seventies',
        'retro vibe',
        '90s look',
        'disposable camera look',
        'make the photo look decades old',
        'give it an old family album look',
        'add a worn retro style',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(
            keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.Sepia))).withDensity(0.2)).withPreserveLuminosity(
              false,
            ),
          ).applyDeferred(photo);
          keep(contrast(-10)).applyDeferred(photo);
          keep(saturation(-20)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-noir',
      label: 'Noir',
      assistantPhrases: [
        'film noir',
        'dramatic black and white',
        'dark detective movie look',
        'noir',
        'cinematic black and white',
        'make it a dark old crime movie',
        'high-contrast black and white drama',
        'give the photo a black and white mystery mood',
      ],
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
      assistantPhrases: [
        'moody',
        'dark and dramatic',
        'gloomy feeling',
        'cinematic moody look',
        'moody aesthetic',
        'dark academia',
        'cinematic dark look',
        'make the picture darker and more dramatic',
        'give it a gloomy cinematic tone',
        'add a deep dramatic mood',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(
            keep(
              keep(photoFilter(PhotoFilter.Preset.new(FilterType.CoolingLight))).withDensity(0.25),
            ).withPreserveLuminosity(false),
          ).applyDeferred(photo);
          keep(contrast(15)).applyDeferred(photo);
          keep(brightness(-10)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-sunny',
      label: 'Sunny',
      assistantPhrases: [
        'sunny',
        'make it look like a sunny day',
        'bright summer feeling',
        'cheerful light',
        'make this feel bright and happy',
        'add sunshine to the photo',
        'give it a warm summer morning look',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(
            keep(
              keep(photoFilter(PhotoFilter.Preset.new(FilterType.WarmingLight))).withDensity(0.2),
            ).withPreserveLuminosity(false),
          ).applyDeferred(photo);
          keep(vibrance(20)).applyDeferred(photo);
          keep(brightness(8)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-cold',
      label: 'Cold',
      assistantPhrases: [
        'colder',
        'cool tones',
        'make it feel cold',
        'blue and icy',
        'make the photo less warm',
        'add chilly blue tones',
        'give it a wintery cool mood',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(
            keep(
              keep(photoFilter(PhotoFilter.Preset.new(FilterType.CoolingLight))).withDensity(0.35),
            ).withPreserveLuminosity(false),
          ).applyDeferred(photo),
        ),
    },
    {
      kind: 'action',
      key: 'action-mood-fade',
      label: 'Fade',
      assistantPhrases: [
        'faded',
        'washed out look',
        'soft matte filter',
        'lower the blacks',
        'matte look',
        'faded aesthetic',
        'make the blacks soft and gray',
        'give it a pale old-print look',
        'take the punch out of the picture',
      ],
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
      assistantPhrases: [
        'sepia',
        'old brown photo',
        'antique look',
        'brown tint',
        'make it look like a brown nineteenth-century photo',
        'give the whole picture a warm brown tone',
        'turn it into an old sepia portrait',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(
            keep(keep(photoFilter(PhotoFilter.Preset.new(FilterType.Sepia))).withDensity(0.35)).withPreserveLuminosity(
              false,
            ),
          ).applyDeferred(photo),
        ),
    },
    {
      kind: 'action',
      key: 'action-mood-dreamy',
      label: 'Dreamy',
      assistantPhrases: [
        'dreamy',
        'soft and glowing',
        'ethereal look',
        'like a dream',
        'ethereal',
        'soft glow aesthetic',
        'make the photo look hazy and magical',
        'add a soft romantic glow',
        'give it a gentle fantasy look',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(
            keep(
              keep(photoFilter(PhotoFilter.Preset.new(FilterType.WarmingLight))).withDensity(0.15),
            ).withPreserveLuminosity(false),
          ).applyDeferred(photo);
          keep(contrast(-15)).applyDeferred(photo);
          keep(saturation(-10)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-cloudy',
      label: 'Cloudy',
      assistantPhrases: [
        'cloudy',
        'overcast day',
        'gray soft light',
        'muted overcast mood',
        'make the weather look gray and cloudy',
        'soften the light like an overcast day',
        'take away the bright sunshine',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(
            keep(
              keep(photoFilter(PhotoFilter.Preset.new(FilterType.CoolingLight))).withDensity(0.2),
            ).withPreserveLuminosity(false),
          ).applyDeferred(photo);
          keep(saturation(-20)).applyDeferred(photo);
          keep(brightness(-6)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-midnight',
      label: 'Midnight',
      assistantPhrases: [
        'midnight',
        'make it look like night',
        'dark blue night look',
        'late night mood',
        'night vibes',
        'make this look like midnight',
        'add deep blue nighttime shadows',
        'give the photo a late-night atmosphere',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep => {
          keep(
            keep(
              keep(photoFilter(PhotoFilter.Preset.new(FilterType.CoolingDark))).withDensity(0.4),
            ).withPreserveLuminosity(false),
          ).applyDeferred(photo);
          keep(brightness(-20)).applyDeferred(photo);
          keep(contrast(15)).applyDeferred(photo);
          keep(saturation(-10)).applyDeferred(photo);
        }),
    },
    {
      kind: 'action',
      key: 'action-mood-ocean',
      label: 'Ocean',
      assistantPhrases: [
        'ocean',
        'sea blue tones',
        'beachy blue look',
        'aqua colors',
        'give the photo coastal blue colors',
        'make it feel like the sea',
        'add turquoise ocean tones',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(
            keep(
              keep(photoFilter(PhotoFilter.Preset.new(FilterType.Underwater))).withDensity(0.35),
            ).withPreserveLuminosity(false),
          ).applyDeferred(photo),
        ),
    },
    {
      kind: 'action',
      key: 'action-mood-forest',
      label: 'Forest',
      assistantPhrases: [
        'forest',
        'green woodland tones',
        'nature filter',
        'earthy greens',
        'make the photo feel like deep woods',
        'add mossy green tones',
        'give it a natural forest mood',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(
            keep(
              keep(photoFilter(PhotoFilter.Preset.new(FilterType.DeepEmerald))).withDensity(0.3),
            ).withPreserveLuminosity(false),
          ).applyDeferred(photo),
        ),
    },
    {
      kind: 'action',
      key: 'action-mood-frost',
      label: 'Frost',
      assistantPhrases: [
        'frost',
        'icy winter look',
        'frozen pale blue',
        'snowy cold mood',
        'make it look freezing cold',
        'add pale snow and ice colors',
        'give the photo a frosty winter mood',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(
            keep(
              keep(photoFilter(PhotoFilter.Preset.new(FilterType.CoolingDark))).withDensity(0.3),
            ).withPreserveLuminosity(false),
          ).applyDeferred(photo),
        ),
    },
    {
      kind: 'action',
      key: 'action-mood-neon',
      label: 'Neon',
      assistantPhrases: [
        'neon',
        'bright neon colors',
        'cyberpunk night',
        'glowing pink and blue',
        'cyberpunk',
        'neon city vibes',
        'make it look like a neon nightclub',
        'add glowing pink blue and purple light',
        'give it a futuristic city-at-night look',
      ],
      group: 'mood',
      deferred: true,
      tool: photo =>
        owning(keep =>
          keep(
            keep(
              keep(photoFilter(PhotoFilter.Preset.new(FilterType.Magenta))).withDensity(0.25),
            ).withPreserveLuminosity(false),
          ).applyDeferred(photo),
        ),
    },
  ],
};
