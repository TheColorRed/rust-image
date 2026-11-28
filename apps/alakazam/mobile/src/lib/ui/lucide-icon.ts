import { devWarn } from '@/src/lib/log';
import type { LucideIcon } from 'lucide-react-native';
import * as icons from 'lucide-react-native/icons';

/**
 * Every Lucide icon, so a plugin can name one in its `plugin.yml` (`icon: sparkles`) and the app draws it. A plugin cannot import an icon
 * itself. All of them are in the app because of this (about 0.7 MB of code, 170 KB in the download, measured 2026-11-27); a short list of
 * allowed icons would be about 40 KB if that ever matters more than letting any plugin use any icon.
 */

/** What an unknown name shows, so a typo in a plugin never breaks the bar it is in. */
const FALLBACK: LucideIcon = icons.Circle;

/** Names already warned about, so each typo is reported once. */
const warned = new Set<string>();

/**
 * The Lucide icon with this name, as lucide.dev writes it (`sparkles`, `rotate-ccw`, `trash-2`), or a plain circle for a name Lucide does
 * not have.
 */
export const lucideIcon = (name: string): LucideIcon => {
  const exported = name
    .split('-')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
  const icon = (icons as Record<string, LucideIcon | undefined>)[exported];
  if (icon) return icon;
  if (!warned.has(name)) {
    warned.add(name);
    devWarn('icons', `Lucide has no icon named "${name}"; see lucide.dev for the names`);
  }
  return FALLBACK;
};
