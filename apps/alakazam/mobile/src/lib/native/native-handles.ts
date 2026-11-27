import { useEffect, useRef, useState } from 'react';

type Keep = {
  <V>(value: V): V;
  <V extends unknown[]>(...values: V): V;
};

/** A native object that the library handed back, which has to be freed. */
export type Handle = { uniffiDestroy(): void };

/** Whether `value` is a native object. This is the only place that knows how one is told apart. */
export const isHandle = (value: unknown): value is Handle =>
  typeof value === 'object' && value !== null && 'uniffiDestroy' in value;

/** The width and height of an image or canvas, or `null` when there is none or it was let go of, which throws when it is asked its size. */
export function sizeOfImage(image: { width(): number; height(): number } | null | undefined): { width: number; height: number } | null {
  try {
    return image ? { width: image.width(), height: image.height() } : null;
  } catch {
    return null;
  }
}

/**
 * Frees native objects now, for the ones that outlive a function or a component (caches, the open photo): whoever replaces or drops
 * one releases it. Nothing (`null`, `undefined`) is skipped, and so is a plain record (a point, a quad, a color's numbers): it is data
 * and has nothing to free, which lets code that releases everything the library gave it do so without asking which is which. This and
 * `keep` are the only ways a handle is freed; nothing else calls `uniffiDestroy`.
 */
export function release(...values: unknown[]) {
  for (const value of values) {
    if (value == null) continue;
    // A subscription that lives and ends with a handle can be kept beside it, so the two never get out of step.
    if (typeof (value as { unsubscribe?: unknown }).unsubscribe === 'function') (value as { unsubscribe(): void }).unsubscribe();
    else if (isHandle(value)) value.uniffiDestroy();
  }
}

/**
 * Puts `next` in `subject` (a subject that owns a native object, such as the photo being edited) and frees what was there. The new value
 * is published first and the old one freed after, so no subscriber is handed, or left holding, an object that has been freed.
 */
export function replaceHandle<T>(subject: { value: T; next(value: T): void }, next: T) {
  const previous = subject.value;
  subject.next(next);
  if (previous !== next) release(previous);
}

/**
 * Makes a handle with `make`, lets `finish` change or fill it, and gives it back for the caller to own. When `finish` throws, the handle
 * is freed first and the error goes on, so a handle that was only half made is never left behind. For a function that returns a copy it
 * changed, which is the shape that forgets this: `building(() => image.clone(), copy => runSteps(copy))`.
 */
export function building<T>(make: () => T, finish: (value: T) => void): T {
  const value = make();
  try {
    finish(value);
  } catch (error) {
    release(value);
    throw error;
  }
  return value;
}

/** What `keep` has been given so far, and the way to free all of it, last kept first. Nothing (`null`, `undefined`) is skipped. */
function scope() {
  const owned: unknown[] = [];
  const free = () => release(...owned.reverse());
  const keep = ((...values: unknown[]) => {
    owned.push(...values.filter((value) => value != null));
    return values.length === 1 ? values[0] : values;
  }) as Keep;
  return { keep, free };
}

/**
 * Runs `work`, then frees everything it kept, as the editor does for its images. Whatever the library hands back is kept, either
 * one value at a time or several in one call. When `work` is async, what it kept is freed once it is done.
 */
export function owning<T>(work: (keep: Keep) => T): T {
  const { keep, free } = scope();
  let result: T;
  try {
    result = work(keep);
  } catch (error) {
    free();
    throw error;
  }
  if (result instanceof Promise) return result.finally(free) as T;
  free();
  return result;
}

/**
 * The same as `owning`, for a component: what `work` keeps lives as long as the component uses it, and is freed when `deps` change
 * or the component goes away. It is made in an effect, so React re-running the effect never leaves a freed handle behind (the
 * "Raw pointer value was null" error). It is `null` for the first render, so the caller waits for it. Never keep a handle in
 * `useMemo` or `useRef` and free it from an effect. State is a render behind, so code that runs between renders (a gesture, a
 * subscription) reads the handle through `alive`, a ref this sets when the handle is made and clears when it is replaced. An effect
 * that uses the handle reads it through `alive` too: Fast Refresh re-runs effects with the value they were rendered with, which
 * may be the one that was just replaced.
 *
 * A replaced handle is freed only after the render that stopped using it has committed. Until then a component that renders on its
 * own (a native view with a state of its own) still holds the old handle in its props, and freeing it sooner is the same error.
 */
export function useOwning<T>(work: (keep: Keep) => T, deps: readonly unknown[], alive?: { current: T | null }): T | null {
  const [value, setValue] = useState<T | null>(null);
  const retired = useRef<(() => void)[]>([]);
  const flush = () => retired.current.splice(0).forEach((free) => free());
  useEffect(() => {
    const { keep, free } = scope();
    const made = work(keep);
    if (alive) alive.current = made;
    setValue(made);
    return () => {
      if (alive) alive.current = null;
      setValue(null);
      retired.current.push(free);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  // Runs once the new value is on screen.
  useEffect(flush, [value]);
  // And when the component goes away, nothing renders after that. Fast Refresh and strict mode run this cleanup too and then mount
  // again straight away, so it waits a tick and frees only if the component did not come back (the new value frees the rest).
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      setTimeout(() => {
        if (!mounted.current) flush();
      }, 0);
    };
  }, []);
  return value;
}
