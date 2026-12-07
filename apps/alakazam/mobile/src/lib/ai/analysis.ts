import { Color } from '@abra/core/color';
import { Area } from '@abra/core/geometry';
import { Mask, TransformAlgorithm, type MaskLike } from '@abra/core/mask';
import { type PersonDetection } from '@alakazam/mobile';
import { detectSkinAsync, findPeopleAsync } from '@alakazam/mobile';
import { dropAiTask, finishAiTask, startAiTask } from '@/src/state/ai-progress';
import { analysisVersion, faceBoxes, people, skinMask } from '@/src/state/analysis';
import type { Spot } from '@/src/lib/project/timeline';
import { cropKey, maskInEditFrame } from '@/src/lib/editor/editor-pictures';
import { owning, release, replaceHandle } from '@/src/lib/native/native-handles';

// The masks made from the skin and the people, kept until either changes: making one takes as long as a pass over the photo.
// The skin and the people are found in the uncropped original, so what the edits use is those cut by the crops that are applied.
// Those copies are made once for a set of crops, and are the original masks themselves while nothing is cropped.
let made:
  | {
      skin: MaskLike | null;
      list: PersonDetection[] | null;
      crops: string;
      /** The skin and the people as they lie on the cropped photo. */
      framedSkin: MaskLike | null;
      framedList: PersonDetection[] | null;
      full: Map<number | null, MaskLike | undefined>;
      sized: Map<string, MaskLike>;
    }
  | undefined;

const cache = () => {
  const crops = cropKey();
  if (made?.skin !== skinMask.value || made.list !== people.value || made.crops !== crops) {
    freeCachedMasks();
    const skin = skinMask.value;
    const list = people.value;
    made = {
      skin,
      list,
      crops,
      framedSkin: crops && skin ? maskInEditFrame(skin) : skin,
      framedList: crops && list ? list.map(framePerson) : list,
      full: new Map(),
      sized: new Map(),
    };
  }
  return made;
};

/** A person with their mask cut by the applied crops, and their box where that mask is. */
const framePerson = (person: PersonDetection): PersonDetection => {
  const mask = maskInEditFrame(person.mask);
  const box = mask.bounds(127);
  return { ...person, mask, ...(box ? { x: box.x, y: box.y, width: box.width, height: box.height } : {}) };
};

/** Frees native masks the cache owns, and its framed source copies when the photo is cropped. */
const freeCachedMasks = () => {
  if (!made) return;
  // `full` can contain either a borrowed source mask or a new per-person mask, while `sized` owns every cached resize.
  // Keep the ownership distinction explicit so invalidating the cache frees its native copies without freeing the AI results.
  const borrowed = new Set<MaskLike>();
  if (made.framedSkin) borrowed.add(made.framedSkin);
  for (const person of made.framedList ?? []) borrowed.add(person.mask);
  const owned = new Set<MaskLike>();
  for (const mask of made.full.values()) if (mask && !borrowed.has(mask)) owned.add(mask);
  for (const mask of made.sized.values()) owned.add(mask);
  if (made.crops) {
    if (made.framedSkin) owned.add(made.framedSkin);
    for (const person of made.framedList ?? []) owned.add(person.mask);
  }
  release(...Array.from(owned));
};

/** The people as they lie on the cropped photo, or null until they are found. Do not free them. */
export const framedPeople = (): PersonDetection[] | null => cache().framedList;

/**
 * The mask of the skin of the person with this id, or of everyone, at the size of the photo the skin was found in. It is nothing
 * while the skin has not been found. The same mask is handed out until the skin or the people change, so do not free it.
 */
const skinMaskOf = (personId: number | null | undefined): MaskLike | undefined => {
  const { full, framedSkin: skin, framedList: list } = cache();
  const id = personId ?? null;
  if (!full.has(id)) {
    const person = id === null ? undefined : list?.find(found => found.id === id);
    full.set(id, person ? (skin ? person.mask.multiplied(skin) : person.mask) : (skin ?? undefined));
  }
  return full.get(id);
};

/**
 * The mask of the skin of the person with this id, or of everyone, resized to `width` x `height`. It is nothing while the skin
 * has not been found. The caller frees it: it is a copy of one that is kept for the next call at this size.
 */
export const skinMaskSized = (
  personId: number | null | undefined,
  width: number,
  height: number,
  except: number[] = [],
): MaskLike | undefined => {
  const mask = skinMaskOf(personId);
  if (!mask) return undefined;
  const { sized } = cache();
  const key = `${personId ?? ''}:${width}x${height}`;
  let held = sized.get(key);
  if (!held) {
    if (sized.size >= 8) {
      release(...Array.from(new Set(sized.values())));
      sized.clear();
    }
    sized.set(key, (held = mask.resized(width, height, TransformAlgorithm.Bilinear)));
  }
  let result = held.resized(width, height, TransformAlgorithm.Bilinear);
  // The people with a value of their own are left out, so theirs replaces this one for them.
  for (const id of except) {
    const person = framedPeople()?.find(found => found.id === id);
    if (!person) continue;
    const there = person.mask.resized(width, height, TransformAlgorithm.Bilinear);
    const rest = result.subtracted(there);
    release(there);
    release(result);
    result = rest;
  }
  return result;
};

/** The box of the person with this id, in the pixels of a photo that is `width` wide. Nothing when there is no such person. */
export const personIn = (width: number, id: number | null | undefined) => {
  const person = id == null ? undefined : framedPeople()?.find(found => found.id === id);
  if (!person) return undefined;
  const scale = width / person.mask.width();
  return {
    id: person.id,
    x: person.x * scale,
    y: person.y * scale,
    width: person.width * scale,
    height: person.height * scale,
    confidence: person.confidence,
  };
};

/**
 * The person whose body is at this point of a photo of this size, or nothing. Where bodies overlap it is the one the mask is
 * surest of there.
 */
export const personAt = (x: number, y: number, width: number, height: number): number | undefined => {
  let found: PersonDetection | undefined;
  let surest = 0;
  for (const person of framedPeople() ?? []) {
    const value = person.mask.get(
      Math.floor((x * person.mask.width()) / width),
      Math.floor((y * person.mask.height()) / height),
    );
    if (value !== undefined && (value > surest || (value === surest && value > 0 && person.confidence > (found?.confidence ?? 0)))) {
      surest = value;
      found = person;
    }
  }
  return found?.id;
};

/**
 * The people who are still in the photo after the edits that replace content (see `replacedSpots`): a person with under a quarter
 * of their body outside the replaced spots has been removed from the picture, so they are no longer there to pick. The people are
 * found once, in the original, so this is worked out from the edits and nothing is saved. `spots` are in the pixels of a photo
 * that is `photoWidth` wide.
 */
export const peopleNotHealed = (
  list: PersonDetection[],
  spots: Spot[],
  photoWidth: number,
): PersonDetection[] => {
  if (spots.length === 0) return list;
  return list.filter(person => {
    const scale = person.mask.width() / photoWidth;
    return owning(keep => {
      // The replaced spots drawn on a mask the size of the person's, so what is left of the person is a subtraction and a count.
      const healed = keep(Mask.empty(person.mask.width(), person.mask.height()));
      const white = keep(Color.fromRgb(255, 255, 255));
      for (const spot of spots) {
        healed.drawArea(keep(Area.circle({ x: spot.x * scale, y: spot.y * scale }, spot.radius * scale)), white, undefined);
      }
      const total = person.mask.coverage(127);
      return total === 0 || keep(person.mask.subtracted(healed)).coverage(127) >= total * 0.25;
    });
  });
};

let detecting: Promise<void> | undefined;

/**
 * Finds the skin of the photo with the skin model, unless it has been found, and redraws the edits that use it. This is the only
 * way the skin model runs: when a control that needs the skin is used, never when a photo opens. Fails if the model is not on
 * the device.
 */
export const detectSkin = (photo: Parameters<typeof detectSkinAsync>[0]): Promise<void> => {
  if (skinMask.value) return Promise.resolve();
  startAiTask('skin');
  detecting ??= detectSkinAsync(photo)
    .then(mask => {
      finishAiTask('skin');
      replaceHandle(skinMask, mask);
      analysisVersion.next(analysisVersion.value + 1);
    })
    .catch(error => {
      // A model that could not run (it is not on the device) did no work, so it leaves nothing on the bar.
      dropAiTask('skin');
      throw error;
    })
    .finally(() => {
      detecting = undefined;
    });
  return detecting;
};

let findingPeople: Promise<PersonDetection[]> | undefined;

/**
 * Finds the people of the photo with the person model, unless they have been found, and keeps them in `people`. It runs when a
 * photo opens (when the model is on the device) and when a person control opens, and both share one run. `isCancelled` is for the
 * photo that started the run: when it has been closed by the time the people are found, they are freed instead of kept. Fails if
 * the model is not on the device.
 */
export const detectPeople = (
  photo: Parameters<typeof findPeopleAsync>[0],
  { isCancelled = () => false, silent = false }: { isCancelled?: () => boolean; silent?: boolean } = {},
): Promise<PersonDetection[]> => {
  if (people.value) return Promise.resolve(people.value);
  if (!findingPeople) {
    // A run the user did not ask for (the photo just opened) stays off the progress bar.
    if (!silent) startAiTask('people');
    findingPeople = findPeopleAsync(photo)
      .then(found => {
        if (!silent) finishAiTask('people');
        if (isCancelled()) found.forEach(person => release(person.mask));
        else people.next(found);
        return found;
      })
      .catch(error => {
        // A run that failed did no work, so it leaves nothing on the bar.
        if (!silent) {
          dropAiTask('people');
        }
        throw error;
      })
      .finally(() => {
        findingPeople = undefined;
      });
  }
  return findingPeople;
};

/** Forgets the skin and the people of the photo that was open, and frees their masks. */
export const clearAnalysis = () => {
  const skin = skinMask.value;
  const list = people.value;
  freeCachedMasks();
  made = undefined;
  skinMask.next(null);
  people.next(null);
  faceBoxes.next(null);
  release(skin);
  for (const person of list ?? []) release(person.mask);
};
