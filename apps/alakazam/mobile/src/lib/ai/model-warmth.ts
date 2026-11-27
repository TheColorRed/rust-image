import { loadAiModelAsync } from '@alakazam/mobile';
import { release } from '@/src/lib/native/native-handles';

type LoadedModel = Awaited<ReturnType<typeof loadAiModelAsync>>;

export type AiModelLifetime = {
  /** Called when the model is registered. Return true to retain it until `onRelease`. */
  retain?: boolean;
  /** Called after each run settles. Return true to release this registration. */
  releaseAfterRun?: (result: { failed: boolean }) => boolean;
  /** Called when the owner explicitly releases the registration. */
  onRelease?: () => void;
};

/** Built-in policies can be composed or replaced by a plugin without extending a central union. */
export const aiModelLifetimes = {
  oneShot: {
    retain: false,
    releaseAfterRun: () => true,
  } satisfies AiModelLifetime,
  multiShot: {
    retain: true,
  } satisfies AiModelLifetime,
} as const;

export type AiModelRegistration = {
  owner: string;
  role: string;
  lifetime: AiModelLifetime;
};

// #region: One model's life
//
// Each model (a `role`) has one entry: where it is in its life (`phase`) and who needs it (`holders` and `runs`). Nothing else is kept, so
// the two cannot disagree. A model is needed while any owner holds it (registered and not yet released) or any run is using it.
//
//   unloaded --load--> loading --arrives--> loaded --nobody needs it--> dropping --timer, still unneeded--> unloaded (freed)
//                         |                    ^                            |
//                         +--fails--> unloaded |                            +--asked for, or needed again--> loaded
//
// - `unloaded`: no model and no load under way. An entry in this phase that nothing needs is removed, so the map only holds models in use.
// - `loading`: one native load is under way, and every caller shares its promise, so a model is never loaded twice at once.
// - `loaded`: the model is there. It stays while it is needed.
// - `dropping`: nothing needs it, so it is freed after the current UI interaction (a timer), never inside the handler that released it.
//   A drop is cancelled the moment the model is asked for or needed again.
//
// A model that nothing needs is dropped whenever it becomes idle, whichever way it got there (a release, the end of a run, or a load that
// arrived after its only owner had already let go). Whether the model is needed is read from `holders` and `runs` each time and is never
// remembered as a request, so a later registration can never be undone by an earlier release.

/** An owner's registration of a model. It holds the model until it is released. */
type Holder = {
  lifetime: AiModelLifetime;
  /** Whether the model had arrived when it was registered. `onRelease` only runs for a registration that completed. */
  ready: boolean;
};

type ModelPhase =
  | { kind: 'unloaded' }
  | { kind: 'loading'; promise: Promise<LoadedModel> }
  | { kind: 'loaded'; model: LoadedModel }
  | { kind: 'dropping'; model: LoadedModel; timer: ReturnType<typeof setTimeout> };

type ModelEntry = {
  phase: ModelPhase;
  /** The owners that registered this model and have not released it, by owner. */
  holders: Map<string, Holder>;
  /** How many runs are using the model now. */
  runs: number;
};

const entries = new Map<string, ModelEntry>();

const entryOf = (role: string): ModelEntry => {
  let entry = entries.get(role);
  if (!entry) {
    entry = { phase: { kind: 'unloaded' }, holders: new Map(), runs: 0 };
    entries.set(role, entry);
  }
  return entry;
};

const needed = (entry: ModelEntry) => entry.holders.size > 0 || entry.runs > 0;

/** Called whenever something stopped needing a model: starts the drop of one that is loaded and idle, and forgets one that is not there. */
const settle = (role: string): void => {
  const entry = entries.get(role);
  if (!entry || needed(entry)) return;
  const phase = entry.phase;
  if (phase.kind === 'unloaded') {
    entries.delete(role);
    return;
  }
  // A load that is under way settles when it arrives, and a drop that is under way is already on its way.
  if (phase.kind !== 'loaded') return;
  const { model } = phase;
  entry.phase = {
    kind: 'dropping',
    model,
    timer: setTimeout(() => {
      // Something may have started to need it in the moment since.
      if (needed(entry)) {
        entry.phase = { kind: 'loaded', model };
        return;
      }
      release(model);
      entry.phase = { kind: 'unloaded' };
      settle(role);
    }, 0),
  };
};

/** The model for `role`: the one there is (a drop under way is cancelled), the load under way, or a new load. */
const load = (role: string): Promise<LoadedModel> => {
  const entry = entryOf(role);
  const phase = entry.phase;
  switch (phase.kind) {
    case 'loaded':
      return Promise.resolve(phase.model);
    case 'dropping':
      clearTimeout(phase.timer);
      entry.phase = { kind: 'loaded', model: phase.model };
      return Promise.resolve(phase.model);
    case 'loading':
      return phase.promise;
    case 'unloaded': {
      const promise: Promise<LoadedModel> = loadAiModelAsync(role).then(
        model => {
          entry.phase = { kind: 'loaded', model };
          // Everyone who wanted it may have let go while it loaded.
          settle(role);
          return model;
        },
        error => {
          entry.phase = { kind: 'unloaded' };
          settle(role);
          throw error;
        },
      );
      entry.phase = { kind: 'loading', promise };
      return promise;
    }
  }
};

// #endregion

/** Loads a model for a tool and keeps it ready until that tool releases it. */
export const registerAiModel = ({ owner, role, lifetime }: AiModelRegistration): Promise<void> => {
  const entry = entryOf(role);
  // Registering again replaces this owner's earlier registration, and the earlier one finding the model later no longer counts.
  const holder: Holder = { lifetime, ready: false };
  entry.holders.set(owner, holder);
  return load(role).then(
    () => {
      if (entry.holders.get(owner) === holder) holder.ready = true;
    },
    error => {
      // A registration whose model never arrived holds nothing.
      if (entry.holders.get(owner) === holder) {
        entry.holders.delete(owner);
        settle(role);
      }
      throw error;
    },
  );
};

/**
 * Releases a tool's hold on the model for `role`, or on every model it holds when no role is given, and frees a model once no other tool
 * or AI run needs it.
 */
export const releaseAiModel = (owner: string, role?: string): void => {
  const roles = role ? [role] : [...entries].filter(([, entry]) => entry.holders.has(owner)).map(([held]) => held);
  for (const released of roles) {
    const entry = entries.get(released);
    const holder = entry?.holders.get(owner);
    if (entry && holder) {
      entry.holders.delete(owner);
      if (holder.ready) holder.lifetime.onRelease?.();
    }
    settle(released);
  }
};

/** Gets a warmed model and keeps it alive until the AI run settles. */
export const runWithAiModel = async <T>(
  registration: AiModelRegistration,
  run: (model: LoadedModel) => Promise<T>,
): Promise<T> => {
  const { owner, role, lifetime } = registration;
  const entry = entryOf(role);
  entry.runs++;
  let failed = false;
  try {
    const loaded = await load(role);
    if (lifetime.retain && !entry.holders.get(owner)?.ready) await registerAiModel(registration);
    return await run(loaded);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    if (lifetime.releaseAfterRun?.({ failed })) releaseAiModel(owner, role);
    entry.runs--;
    settle(role);
  }
};
