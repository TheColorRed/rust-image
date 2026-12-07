import type { AdjustmentValue } from '@/src/lib/project/edit-sections';
import { NativeModules, Platform } from 'react-native';

/**
 * The editable slider values and applied actions currently used to render a project's control stack.
 */
export interface ProjectRecipe {
  /** A number for a slider control with one slider (as saved before controls could have several), an array for several. */
  adjustments: Record<string, AdjustmentValue>;
  appliedActions: string[];
}

export interface SavedPersonDetection {
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
}

/**
 * One saved project: a folder in the app's files folder (kept until the user deletes it, unlike the cache) holding
 * the untouched original, `source.<ext>`, the final image, `resultFile`, and `project.json`, which is this object
 * without `dir`.
 */
export interface Project {
  /** Version 2 stores a saved document stack and no session undo history. */
  version: 2;
  id: string;
  name: string;
  /** The original's file name inside the project folder. A plugin project has none: it is made of what its controls hold (see `plugin`). */
  sourceFile?: string;
  /**
   * Set on a project made in a plugin workspace instead of from a photo. It holds what the workspace's controls held when it was last
   * changed, so opening the project puts them back. The pictures its file pickers picked are frozen copies inside the project folder.
   */
  plugin?: {
    pluginId: string;
    workspaceId: string;
    /** Each control's value, by the control's key (see `plugin-workspace`). Controls with no value, like headings and pickers, are not here. */
    values: Record<string, unknown>;
    /** Each file picker's pictures, by the picker's key: their names, and the files in the project folder they were copied to. */
    pickers: Record<string, { name?: string; file: string }[]>;
    /** What the plugin kept with `app.saved`, as plain data, by the plugin's own names. */
    state?: Record<string, unknown>;
  };
  /** The flattened result shown in project lists and while saved control images load. */
  resultFile?: string;
  /** The current control settings. Session-only undo/redo state is not part of a project's editable state. */
  recipe: ProjectRecipe;
  /** Per-control flattened pixels, used to restore the render cache without rerunning the controls on open. */
  layers: { signature: string; file: string }[];
  /** The baked base after crop and pixel-changing tools, separate from the editable controls. */
  baseFile?: string;
  /** Crops applied to the source frame, retained so saved masks and the before view keep the correct framing. */
  savedCrops: { left: number; top: number; right: number; bottom: number; turn?: number }[];
  /**
   * Every mask the AI models made for the original, one lossless gray WebP each, by name (see `saved-masks.ts`). Opening the project
   * loads them instead of running the models, so editable controls use the same masks even when the models are not on this device.
   */
  masks?: { name: string; file: string }[];
  /** The groups of masks (`makeup`, `hair`, `subject`) whose models have run, including ones that found nothing. */
  maskGroups?: string[];
  /** Metadata for the people, whose masks are in `masks` as `person:<id>`. An empty array means detection ran and found nobody. */
  people?: SavedPersonDetection[];
  /**
   * The square around each person's face, by the person's id, in the pixels the people were found in. Opening the project loads them
   * instead of running the face models. An empty object means the models ran and found no face.
   */
  faceBoxes?: Record<number, { x: number; y: number; width: number; height: number }>;
  createdAt: number;
  modifiedAt: number;
  /** The project folder as a `file://` URI. Filled in when the project is read, never saved. */
  dir: string;
}

type ProjectStoreModule = {
  createProject(sourceUri: string, fileName: string): Promise<string>;
  createPluginProject(name: string, pluginJson: string): Promise<string>;
  addProjectFile(id: string, sourceUri: string, fileName: string): Promise<string>;
  listProjects(): Promise<string[]>;
  writeProject(id: string, json: string): Promise<void>;
  deleteProject(id: string): Promise<boolean>;
  duplicateProject(id: string, name: string): Promise<string>;
};

const store = NativeModules.ProjectStore as ProjectStoreModule | undefined;

function native(): ProjectStoreModule {
  if (Platform.OS !== 'android' || !store?.createProject) {
    throw new Error('The installed app is older than this code. Rebuild it with npm run dev:android.');
  }
  return store;
}

/** The original image of a project, as a `file://` URI. */
export const projectSourceUri = (project: Project) => {
  if (!project.sourceFile) throw new Error(`The project ${project.name} was not made from a photo`);
  return `${project.dir}/${project.sourceFile}`;
};

/** What to show for a project: its final image if it has been edited, otherwise the original. A plugin project shows its first picture. */
export const projectImageUri = (project: Project) => {
  const file = project.resultFile ?? project.sourceFile;
  if (!file) throw new Error(`The project ${project.name} has no image`);
  return `${project.dir}/${file}`;
};

/**
 * A project as the store gives it, with the lists a `project.json` saved before they existed does not have. The old file is left as it
 * is; the lists are filled in each time it is read, and saved with the next write.
 */
const parseProject = (json: string): Project => {
  const project = JSON.parse(json) as Project;
  project.layers ??= [];
  project.savedCrops ??= [];
  // Keep edits made with the former Makeup plugin ID when its controls now use the Beauty ID.
  const oldPluginPrefix = 'alakazam.makeup.';
  const newPluginPrefix = 'alakazam.beauty.';
  const renamedKey = (key: string) => key.startsWith(oldPluginPrefix) ? `${newPluginPrefix}${key.slice(oldPluginPrefix.length)}` : key;
  if (project.recipe) {
    project.recipe.adjustments = Object.fromEntries(
      Object.entries(project.recipe.adjustments).map(([key, value]) => [renamedKey(key), value]),
    );
    project.recipe.appliedActions = project.recipe.appliedActions.map(renamedKey);
  }
  return project;
};

/** Copies an image (`content://` or `file://`) into a new project folder. */
export async function createProject(sourceUri: string, fileName: string): Promise<Project> {
  return parseProject(await native().createProject(sourceUri, fileName));
}

/** Makes a project with no photo, for a plugin workspace. Its `plugin` has no controls saved yet. */
export async function createPluginProject(name: string, pluginId: string, workspaceId: string): Promise<Project> {
  const plugin = { pluginId, workspaceId, values: {}, pickers: {} };
  return parseProject(await native().createPluginProject(name, JSON.stringify(plugin)));
}

/** Copies a file into the project's folder and returns the name it has there. */
export async function addProjectFile(id: string, sourceUri: string, fileName: string): Promise<string> {
  return native().addProjectFile(id, sourceUri, fileName);
}

/** Every saved project, newest first. */
export async function listProjects(): Promise<Project[]> {
  return (await native().listProjects()).map(parseProject);
}

/** Saves the project's name, edit recipe and final image's name. `dir` is not saved; the source image is never rewritten. */
export async function writeProject({ dir: _dir, ...project }: Project): Promise<void> {
  return native().writeProject(project.id, JSON.stringify(project));
}

/** Copies a saved project, with all its edits, into a new project named `name`. The original is not changed. */
export async function duplicateProject(id: string, name: string): Promise<Project> {
  const duplicate = native().duplicateProject;
  if (!duplicate) throw new Error('The installed app is older than this code. Rebuild it with npm run dev:android.');
  return parseProject(await duplicate(id, name));
}

/** Deletes the project's folder. The photo it was made from is never touched. */
export async function deleteProject(id: string): Promise<boolean> {
  return native().deleteProject(id);
}
