/**
 * Timing output for a plugin workspace, to find where the time of a slow control goes: which control was changed, when the plugin began and
 * finished making the canvas, and how long after the press the first new frame was drawn. One `[action]` line per step, in logcat (tag
 * `ReactNativeJS`), in development builds only.
 */

type Pending = { label: string; value: string; started: number };

/** The control that was changed and has not been seen on the screen yet. */
let pending: Pending | null = null;
/** The wait for a frame that is under way, so asking again for the same picture does not start the wait over. */
let waiting: { preview: { framesDrawn(): bigint | number }; action: Pending } | null = null;

/** Two changes to one control this close together are one drag. */
const SAME_DRAG_MS = 400;
/** A change that shows nothing new (a control that only opens a panel) is given up on after this long. */
const GIVE_UP_MS = 5000;

const shown = (value: unknown) => {
  try {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return text === undefined ? '' : text.length > 40 ? `${text.slice(0, 40)}…` : text;
  } catch {
    return String(value);
  }
};

/** When the plugin editor screen began opening, until its first picture is on the screen. */
let openedAt: number | null = null;

// A timer that should fire every 50 ms says so when it is late: the JavaScript thread was busy for that long and nothing it handles (a press, a
// drag, the redraw of a control) could run. The change that was being handled is named, so a stall can be put against it.
const TICK_MS = 50;
const LATE_MS = 80;
if (__DEV__) {
  let lastTick = Date.now();
  setInterval(() => {
    const now = Date.now();
    const late = now - lastTick - TICK_MS;
    lastTick = now;
    if (late > LATE_MS) {
      console.log(`[lag] the JavaScript thread was blocked for about ${late} ms${pending ? ` while handling "${pending.label}"` : ''}`);
    }
  }, TICK_MS);
}

export const actionTrace = {
  /** The plugin editor screen began opening: from here to the first picture on the screen is what a person waits for when they open a project. */
  opened() {
    if (!__DEV__) return;
    openedAt = Date.now();
    console.log('[open] the plugin editor screen began opening');
  },

  /** Says a step of opening, and how long after the screen began it happened. */
  since(what: string) {
    if (!__DEV__ || openedAt === null) return;
    console.log(`[open] ${what}, ${Date.now() - openedAt} ms after the screen began`);
  },

  /** A control was changed. */
  start(label: string, value?: unknown) {
    if (!__DEV__) return;
    const now = Date.now();
    if (pending && pending.label === label && now - pending.started < SAME_DRAG_MS) {
      // A drag: it is the newest change that is waited for, and one line says it began.
      pending = { label, value: shown(value), started: now };
      return;
    }
    pending = { label, value: shown(value), started: now };
    console.log(`[action] changed "${label}" to ${pending.value}`);
  },

  /** Says a step of the change that is waiting, and how long after the press it happened. */
  note(what: string) {
    if (!__DEV__ || !pending) return;
    console.log(`[action] "${pending.label}": ${what}, ${Date.now() - pending.started} ms after the press`);
  },

  /** Whether a change is waiting to be seen. */
  waiting() {
    return pending !== null;
  },

  /**
   * Waits for the first frame `preview` draws after now, with the plugin done making its canvas (`building` says it is not), and says how
   * long after the press that was.
   */
  expectFrame(preview: { framesDrawn(): bigint | number }, building: () => boolean) {
    if (!__DEV__ || !pending) return;
    const action = pending;
    if (waiting && waiting.preview === preview && waiting.action === action) return;
    const mine = { preview, action };
    waiting = mine;
    let baseline = 0;
    try {
      baseline = Number(preview.framesDrawn());
    } catch {
      return;
    }
    const check = () => {
      if (waiting !== mine || pending !== action) return;
      const waited = Date.now() - action.started;
      try {
        if (!building() && Number(preview.framesDrawn()) > baseline) {
          console.log(`[action] "${action.label}" is on the screen ${waited} ms after the press`);
          actionTrace.since('the first picture is on the screen');
          openedAt = null;
          pending = null;
          waiting = null;
          return;
        }
      } catch {
        waiting = null;
        return;
      }
      if (waited > GIVE_UP_MS) {
        console.log(`[action] "${action.label}": no new frame within ${GIVE_UP_MS / 1000} s, so nothing was redrawn`);
        pending = null;
        waiting = null;
        return;
      }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  },
};
