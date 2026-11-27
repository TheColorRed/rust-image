import { BehaviorSubject } from 'rxjs';

/** An open request for a picker, which its host shows and answers. `id` is new for each request, so the host shows a new picker for it. */
export type PickRequest<Options, Result> = { id: number; options: Options; resolve: (result: Result | null) => void };

/**
 * One picker that any part of the app can ask for an answer, plugin or not (the color picker, the curve editor, the gradient editor).
 * `request` is what the picker is open for, or nothing when it is closed; its host (`PickerHost`) shows it and answers with `finish`.
 * `pick` opens it and gives back the answer the person made when they press OK, or `null` when they cancel. Asking while it is open
 * cancels the one before.
 */
export function pickerChannel<Options, Result>() {
  let nextId = 0;
  const request = new BehaviorSubject<PickRequest<Options, Result> | null>(null);
  return {
    request,
    request$: request.asObservable(),
    pick: (options: Options) =>
      new Promise<Result | null>(resolve => {
        request.value?.resolve(null);
        request.next({ id: nextId++, options, resolve });
      }),
    /** Closes the picker and answers the request: the result, or `null` for cancel. */
    finish: (result: Result | null) => {
      const open = request.value;
      request.next(null);
      open?.resolve(result);
    },
  };
}

export type PickerChannel<Options, Result> = ReturnType<typeof pickerChannel<Options, Result>>;
