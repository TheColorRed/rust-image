import { type EditablePhoto } from '@/src/lib/editor/edit-source';
import { errorMessage } from '@/src/lib/utils/error-message';
import { deleteMediaFromCache } from '@/src/lib/native/media-file';
import { createProject, deleteProject, duplicateProject, listProjects, writeProject, type Project } from '@/src/lib/project/project-store';
import { Alert } from 'react-native';
import { BehaviorSubject } from 'rxjs';

/** Every saved project, most recently modified first. They live in the app's files folder, so they are still here after a restart. */
export const projects = new BehaviorSubject<Project[]>([]);
export const projects$ = projects.asObservable();

const byLastModified = (a: Project, b: Project) => b.modifiedAt - a.modifiedAt;

/** Makes a project from a photo (Camera Roll or file picker) and adds it to `projects`. Returns it, or nothing if it failed. */
export async function addProject(photo: EditablePhoto): Promise<Project | undefined> {
  try {
    const project = await createProject(photo.uri, photo.fileName ?? `photo-${Date.now()}.jpg`);
    projects.next([...projects.value, project].sort(byLastModified));
    // A picker leaves its own temporary copy in the cache; the project has its own now.
    await deleteMediaFromCache(photo.uri);
    return project;
  } catch (error) {
    Alert.alert('Could not add the image', errorMessage(error));
  }
}

/** Saves a plugin project that is not in `projects` yet: writes it, then adds it, so the grid never shows it without its picture. */
export async function addPluginProject(project: Project): Promise<void> {
  await writeProject(project);
  projects.next([...projects.value, project].sort(byLastModified));
}

/**
 * Copies a saved project with all its edits, so one look can be kept while the editing goes on in the copy. The caller saves the open
 * project first. It is named like a file manager would: "Photo copy", then "Photo copy 2". Returns the copy, or nothing if it failed.
 */
export async function copyProject(project: Project): Promise<Project | undefined> {
  try {
    // A copy of a copy is "Photo copy 2", not "Photo copy copy".
    const base = project.name.replace(/ copy( \d+)?$/, '');
    const taken = new Set(projects.value.map(existing => existing.name));
    let name = `${base} copy`;
    for (let number = 2; taken.has(name); number++) name = `${base} copy ${number}`;
    const copy = await duplicateProject(project.id, name);
    projects.next([...projects.value, copy].sort(byLastModified));
    return copy;
  } catch (error) {
    Alert.alert('Could not make a copy', errorMessage(error));
  }
}

/** Deletes the projects and takes them off the list. The photos they were made from are never touched. */
export async function removeProjects(ids: string[]): Promise<void> {
  projects.next(projects.value.filter(project => !ids.includes(project.id)));
  try {
    await Promise.all(ids.map(deleteProject));
  } catch (error) {
    Alert.alert('Could not delete a project', errorMessage(error));
  }
}

/** Fills `projects` from the files folder, so projects from an earlier run are still there. Call once at startup. */
export async function restoreProjects(): Promise<void> {
  try {
    const known = new Set(projects.value.map(project => project.id));
    const listed = await listProjects();
    // A plugin project whose first save never finished has no picture and nothing to open, so it is removed instead of breaking the grid.
    const empty = listed.filter(project => !project.sourceFile && !project.resultFile);
    if (empty.length > 0) await Promise.all(empty.map(project => deleteProject(project.id)));
    const restored = listed.filter(project => !known.has(project.id) && !empty.includes(project));
    projects.next([...projects.value, ...restored].sort(byLastModified));
  } catch (error) {
    Alert.alert('Could not restore the projects', errorMessage(error));
  }
}

/** Saves a changed project and swaps it into `projects`, so the grid shows its new final image. */
export async function updateProject(project: Project): Promise<void> {
  projects.next(projects.value.map(existing => (existing.id === project.id ? project : existing)).sort(byLastModified));
  await writeProject(project);
}
