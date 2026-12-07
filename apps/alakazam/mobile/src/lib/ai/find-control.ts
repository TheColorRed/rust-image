import type { EditControl, EditSection, FromText, TextSetting } from '@/src/lib/project/edit-sections';
import type { AssistantTargetSpec } from '@alakazam/sdk';

/**
 * The app's side of finding a control from what a person typed: which controls can be found and with what words, and where one is. The
 * finding itself (the text model, ranking, reading settings) is the Find a tool plugin's, which reaches these through `app.controls`.
 */

/**
 * How a tool that works on the whole photo takes its settings from words when it has none of its own: from the fields of its `ask`
 * dialog, which already say what it needs ("Find", "New color"). What was read becomes the dialog's answers, and the tool runs as if the
 * person had filled it in, but only when every field it needs was read. A tool that needs a picture or a hand-drawn `area` cannot be run
 * from words unless it declares an `assistantTarget` so the app can find that geometry from the text.
 */
export const askFromText = (control: EditControl): FromText | undefined => {
  if (control.kind === 'tool' && control.assistantTarget && control.panel !== 'photo') return undefined;
  if (control.kind !== 'tool' || control.panel !== 'photo' || !control.photo?.ask) return undefined;
  const fields = control.photo.ask.fields;
  if (fields.some(field => field.kind === 'picture')) return undefined;
  const settings: TextSetting[] = fields.flatMap((field): TextSetting[] => {
    switch (field.kind) {
      case 'text':
        return [{ name: field.name, type: 'text', description: `${field.label ?? field.name}: ${field.placeholder}` }];
      case 'number':
        return [{ name: field.name, type: 'number', description: field.label, min: field.min, max: field.max }];
      case 'choice':
        return [{ name: field.name, type: 'choice', description: field.label, options: field.options }];
      default:
        return [];
    }
  });
  return {
    settings,
    edit: read => {
      const answers: Record<string, string | number> = {};
      for (const field of fields) {
        const value = read[field.name];
        if (field.kind === 'text') {
          if (typeof value === 'string' && value.trim()) answers[field.name] = value.trim();
          else if (!field.optional) return undefined;
        } else if (field.kind === 'number') {
          answers[field.name] = typeof value === 'number' ? value : field.value;
        } else if (field.kind === 'choice') {
          answers[field.name] = typeof value === 'string' ? value : (field.value ?? field.options[0]);
        }
      }
      return { tool: control.key, answers };
    },
  };
};

/**
 * How `control` takes its settings from words: its own `fromText`, the fields of its `ask` dialog (`askFromText`), or, for a group, its one
 * control inside that has a way. A plugin often places a group under one name (Beauty's Hair is the group that holds Hair Color), and words
 * that find the group set what is in it. A group with several controls that take words has none: which one was meant is not known.
 */
export const fromTextOf = (control: EditControl): FromText | undefined => {
  const own = control.fromText ?? askFromText(control);
  if (own || control.kind !== 'group') return own;
  const inside = control.controls.flatMap(child => fromTextOf(child) ?? []);
  return inside.length === 1 ? inside[0] : undefined;
};

/**
 * A control a person can find by typing: its key, the name they see, where it is (the section and groups on the way to it, such as
 * "Beauty > Makeup"), how they might ask for it and the settings it takes from words.
 */
export type FindableControl = {
  key: string;
  label: string;
  place: string;
  assistantPhrases: string[];
  settings?: TextSetting[];
  cloud?: boolean;
  assistantTarget?: AssistantTargetSpec;
};

/** Every control with assistant phrases in these sections, including controls in groups where plugins place their controls. */
export const findableControls = (
  sections: readonly { label: string; controls: readonly EditControl[] }[],
): FindableControl[] => {
  const found: FindableControl[] = [];
  const visit = (controls: readonly EditControl[], place: string) => {
    for (const control of controls) {
      if (control.assistantPhrases?.length) {
        const fromText = fromTextOf(control);
        const settings = fromText?.settings ? [...fromText.settings] : [];
        if (control.assistantTarget && !control.assistantTarget.setting) {
          settings.push({ name: 'target', type: 'text', description: control.assistantTarget.description });
        }
        found.push({
          key: control.key,
          label: control.label,
          place,
          assistantPhrases: control.assistantPhrases,
          settings: settings.length ? settings : undefined,
          cloud: control.cloud,
          assistantTarget: control.assistantTarget,
        });
      }
      if (control.kind === 'group') visit(control.controls, `${place} > ${control.label}`);
    }
  };
  for (const section of sections) visit(section.controls, section.label);
  return found;
};

/** A control by its key, with the section it is in and the groups on the way to it (outermost first), or `undefined` when there is none. */
export const locateControl = (
  sections: readonly EditSection[],
  key: string,
): { control: EditControl; section: EditSection; groups: EditControl[] } | undefined => {
  const search = (
    controls: readonly EditControl[],
    groups: EditControl[],
  ): { control: EditControl; groups: EditControl[] } | undefined => {
    for (const control of controls) {
      if (control.key === key) return { control, groups };
      if (control.kind === 'group' || control.kind === 'mixed') {
        const inner = search(control.controls, [...groups, control]);
        if (inner) return inner;
      }
    }
    return undefined;
  };
  for (const section of sections) {
    const found = search(section.controls, []);
    if (found) return { ...found, section };
  }
  return undefined;
};
