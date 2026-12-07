package com.alakazam.mobile

import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.UUID

/**
 * Keeps projects in the app's files folder, which Android only clears on uninstall or "clear data" (unlike the cache).
 * Each project is a folder, `projects/<id>/`, holding `source.<ext>` (the untouched original copied in once) and
 * `project.json` (the name, timestamps and editable control values), the baked document base, the flattened composite,
 * and the per-control pixel stack. Undo history is session-only. The source is never rewritten.
 */
@ReactModule(name = ProjectStoreModule.NAME)
class ProjectStoreModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  companion object {
    const val NAME = "ProjectStore"
    private const val PROJECT_FILE = "project.json"
    private const val PRESETS_FILE = "presets.json"
  }

  override fun getName() = NAME

  private val root get() = File(context.filesDir, "projects")
  private val presetsFile get() = File(File(context.filesDir, "presets"), PRESETS_FILE)

  /** Writes a shared file atomically, just as project.json is written. */
  private fun writePresetsFile(json: String) {
    val folder = presetsFile.parentFile ?: throw IOException("Could not find the presets folder")
    if (!folder.exists() && !folder.mkdirs()) throw IOException("Could not create the presets folder")
    val temporary = File(folder, "$PRESETS_FILE.tmp")
    FileOutputStream(temporary).use { it.write(json.toByteArray()) }
    if (!temporary.renameTo(presetsFile)) throw IOException("Could not save $PRESETS_FILE")
  }

  /** The folder for a project id. Ids are generated here, so anything with a path separator is refused. */
  private fun folderOf(id: String): File {
    require(id.matches(Regex("[A-Za-z0-9-]+"))) { "Invalid project id: $id" }
    return File(root, id)
  }

  /** Writes the file in one step: a crash mid-save leaves the old project.json, never half of a new one. */
  private fun writeProjectFile(folder: File, json: JSONObject) {
    val temporary = File(folder, "$PROJECT_FILE.tmp")
    FileOutputStream(temporary).use { it.write(json.toString().toByteArray()) }
    if (!temporary.renameTo(File(folder, PROJECT_FILE))) throw IOException("Could not save $PROJECT_FILE")
  }

  /** The project as the app sees it: its project.json plus `dir`, the folder as a `file://` URI. */
  private fun readProject(folder: File): JSONObject =
    JSONObject(File(folder, PROJECT_FILE).readText()).put("dir", Uri.fromFile(folder).toString())

  /** Copies the image (a `content://` or `file://` URI) into a new project folder and returns the new project as JSON. */
  @ReactMethod
  fun createProject(sourceUri: String, fileName: String, promise: Promise) {
    var folder: File? = null
    try {
      val id = UUID.randomUUID().toString()
      val name = File(fileName).name.ifBlank { "image" }
      val extension = name.substringAfterLast('.', "jpg").lowercase().filter { it.isLetterOrDigit() }.ifBlank { "jpg" }
      val sourceFile = "source.$extension"
      folder = folderOf(id)
      if (!folder.mkdirs()) throw IOException("Could not create the project folder")

      context.contentResolver.openInputStream(Uri.parse(sourceUri))?.use { input ->
        FileOutputStream(File(folder, sourceFile)).use { output -> input.copyTo(output) }
      } ?: throw IOException("Could not open the image: $sourceUri")

      val now = System.currentTimeMillis()
      writeProjectFile(
        folder,
        JSONObject()
          .put("version", 2)
          .put("id", id)
          .put("name", name)
          .put("sourceFile", sourceFile)
          .put("recipe", JSONObject().put("adjustments", JSONObject()).put("appliedActions", JSONArray()))
          .put("layers", JSONArray())
          .put("savedCrops", JSONArray())
          .put("createdAt", now)
          .put("modifiedAt", now),
      )
      promise.resolve(readProject(folder).toString())
    } catch (error: Exception) {
      folder?.deleteRecursively()
      promise.reject("PROJECT_CREATE_FAILED", "Could not create the project", error)
    }
  }

  /** Makes a project folder for a plugin workspace, which has no source photo, and returns the new project as JSON. `pluginJson` is its `plugin` object. */
  @ReactMethod
  fun createPluginProject(name: String, pluginJson: String, promise: Promise) {
    var folder: File? = null
    try {
      val id = UUID.randomUUID().toString()
      folder = folderOf(id)
      if (!folder.mkdirs()) throw IOException("Could not create the project folder")
      val now = System.currentTimeMillis()
      writeProjectFile(
        folder,
        JSONObject()
          .put("version", 2)
          .put("id", id)
          .put("name", name)
          .put("recipe", JSONObject().put("adjustments", JSONObject()).put("appliedActions", JSONArray()))
          .put("layers", JSONArray())
          .put("savedCrops", JSONArray())
          .put("plugin", JSONObject(pluginJson))
          .put("createdAt", now)
          .put("modifiedAt", now),
      )
      promise.resolve(readProject(folder).toString())
    } catch (error: Exception) {
      folder?.deleteRecursively()
      promise.reject("PROJECT_CREATE_FAILED", "Could not create the project", error)
    }
  }

  /** Copies a file (a `content://` or `file://` URI) into a project's folder as `pick-<random>-<name>` and returns that name. `writeProject` deletes the ones the project no longer lists. */
  @ReactMethod
  fun addProjectFile(id: String, sourceUri: String, fileName: String, promise: Promise) {
    try {
      val folder = folderOf(id)
      if (!folder.isDirectory) throw IOException("No such project: $id")
      val safeName = File(fileName).name.filter { it.isLetterOrDigit() || it == '.' || it == '-' || it == '_' }.ifBlank { "image" }
      val stored = "pick-${UUID.randomUUID().toString().take(8)}-$safeName"
      context.contentResolver.openInputStream(Uri.parse(sourceUri))?.use { input ->
        FileOutputStream(File(folder, stored)).use { output -> input.copyTo(output) }
      } ?: throw IOException("Could not open the file: $sourceUri")
      promise.resolve(stored)
    } catch (error: Exception) {
      promise.reject("PROJECT_FILE_FAILED", "Could not add the file to the project", error)
    }
  }

  /** Every project as JSON, newest first. A folder without a readable project.json is skipped, not fatal. */
  @ReactMethod
  fun listProjects(promise: Promise) {
    try {
      // A `.tmp` folder is a copy that was being made when the app died; it is cleaned up here, never listed.
      root.listFiles { entry -> entry.isDirectory && entry.name.endsWith(".tmp") }?.forEach { it.deleteRecursively() }
      val projects = root.listFiles { entry -> entry.isDirectory }
        ?.mapNotNull { folder -> runCatching { readProject(folder) }.getOrNull() }
        ?.sortedByDescending { it.optLong("createdAt") }
        ?: emptyList()
      val result = Arguments.createArray()
      projects.forEach { result.pushString(it.toString()) }
      promise.resolve(result)
    } catch (error: Exception) {
      promise.reject("PROJECT_LIST_FAILED", "Could not list the projects", error)
    }
  }

  /** Saves a project's document metadata. The source image is never rewritten. */
  @ReactMethod
  fun writeProject(id: String, json: String, promise: Promise) {
    try {
      val folder = folderOf(id)
      if (!folder.isDirectory) throw IOException("No such project: $id")
      val project = JSONObject(json).put("modifiedAt", System.currentTimeMillis())
      writeProjectFile(folder, project)
      // Each save writes new immutable render files; remove any snapshots no longer referenced by the document.
      val retained = mutableSetOf<String>()
      project.optString("resultFile").takeIf(String::isNotEmpty)?.let(retained::add)
      project.optString("baseFile").takeIf(String::isNotEmpty)?.let(retained::add)
      val layers = project.optJSONArray("layers") ?: JSONArray()
      for (index in 0 until layers.length()) {
        layers.optJSONObject(index)?.optString("file")?.takeIf(String::isNotEmpty)?.let(retained::add)
      }
      // A plugin project keeps the pictures its controls picked: `plugin.pickers` is { control key: [{ name, file }] }.
      val pickers = project.optJSONObject("plugin")?.optJSONObject("pickers")
      pickers?.keys()?.forEach { key ->
        val files = pickers.optJSONArray(key) ?: return@forEach
        for (index in 0 until files.length()) files.optJSONObject(index)?.optString("file")?.takeIf(String::isNotEmpty)?.let(retained::add)
      }
      folder.listFiles { entry ->
        (entry.name.startsWith("result") || entry.name.startsWith("base-") || entry.name.startsWith("layer-") || entry.name.startsWith("pick-")) &&
          entry.name !in retained
      }?.forEach { it.delete() }
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("PROJECT_WRITE_FAILED", "Could not save the project", error)
    }
  }

  /**
   * Makes a copy: a new project folder holding a copy of everything the project has saved (source, base, layers, masks, result), under
   * a new id and `name`. `project.json` names its files without paths, so every reference still points at the copy's own files.
   * The copy is built in a temporary folder and renamed into place, so a crash never leaves a half-copied project in the list.
   */
  @ReactMethod
  fun duplicateProject(id: String, name: String, promise: Promise) {
    var temporary: File? = null
    try {
      val from = folderOf(id)
      if (!from.isDirectory) throw IOException("No such project: $id")
      val newId = UUID.randomUUID().toString()
      val destination = folderOf(newId)
      temporary = File(root, "$newId.tmp")
      from.copyRecursively(temporary, overwrite = false)
      val now = System.currentTimeMillis()
      writeProjectFile(
        temporary,
        JSONObject(File(temporary, PROJECT_FILE).readText()).put("id", newId).put("name", name).put("createdAt", now).put("modifiedAt", now),
      )
      if (!temporary.renameTo(destination)) throw IOException("Could not make the copy")
      promise.resolve(readProject(destination).toString())
    } catch (error: Exception) {
      temporary?.deleteRecursively()
      promise.reject("PROJECT_DUPLICATE_FAILED", "Could not make a copy of the project", error)
    }
  }

  /** Deletes the project's whole folder. The photo it was made from is never touched. */
  @ReactMethod
  fun deleteProject(id: String, promise: Promise) {
    try {
      promise.resolve(folderOf(id).deleteRecursively())
    } catch (error: Exception) {
      promise.reject("PROJECT_DELETE_FAILED", "Could not delete the project", error)
    }
  }

  /** The user's reusable, non-destructive edit recipes. They are global, not part of a photo project. */
  @ReactMethod
  fun listPresets(promise: Promise) {
    try {
      promise.resolve(if (presetsFile.isFile) presetsFile.readText() else "[]")
    } catch (error: Exception) {
      promise.reject("PRESET_LIST_FAILED", "Could not list presets", error)
    }
  }

  @ReactMethod
  fun writePresets(json: String, promise: Promise) {
    try {
      // Refuse corrupt data before replacing the good file.
      JSONArray(json)
      writePresetsFile(json)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("PRESET_WRITE_FAILED", "Could not save presets", error)
    }
  }
}
