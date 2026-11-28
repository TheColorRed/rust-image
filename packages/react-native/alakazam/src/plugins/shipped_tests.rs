//! The plugins that ship in this repository (`apps/alakazam/mobile/plugins/<folder>/plugin.yml`, every one of them) are valid, and say the truth about their
//! files: every file a contribution names is listed to download, exists, and has the SHA-256 the plugin lists. A plugin that is wrong
//! here would fail only on a phone, when someone tries to install it, so it is checked where it is written.

use super::PluginManifest;
use sha2::{Digest, Sha256};
use std::{fs, path::PathBuf};

fn hash(p_path: &std::path::Path) -> String {
  Sha256::digest(fs::read(p_path).unwrap()).iter().map(|byte| format!("{byte:02x}")).collect()
}

/// The folder of every plugin that ships: each folder of `apps/alakazam/mobile/plugins` with a `plugin.yml`. Every Alakazam plugin is there,
/// the AI model plugins with their model files in their own folder.
fn shipped() -> Vec<PathBuf> {
  let app = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../apps/alakazam/mobile/plugins");
  let mut found: Vec<PathBuf> =
    fs::read_dir(&app).unwrap().flatten().map(|entry| entry.path()).filter(|dir| dir.join("plugin.yml").is_file()).collect();
  found.sort();
  found
}

#[test]
fn every_shipped_plugin_is_valid_and_its_files_are_what_it_lists() {
  let plugins = shipped();
  assert!(plugins.len() >= 15, "the shipped plugins are found: {}", plugins.len());
  let ids: Vec<String> = plugins
    .iter()
    .map(|dir| PluginManifest::parse(&fs::read_to_string(dir.join("plugin.yml")).unwrap()).unwrap().id)
    .collect();
  for dir in plugins {
    let name = dir.file_name().unwrap().to_string_lossy().into_owned();
    let manifest = PluginManifest::parse(&fs::read_to_string(dir.join("plugin.yml")).unwrap())
      .unwrap_or_else(|error| panic!("{name}: {error}"));
    // The folder a plugin sits in does not matter to it, here or where it is downloaded from: its id is what names it. A folder of
    // plugins that add AI models starts with `ai-` by convention, so they can be told apart.
    // A plugin can only depend on one that exists.
    for dependency in &manifest.dependencies {
      assert!(ids.contains(&dependency.id), "{name} depends on {}, which is not a plugin that ships", dependency.id);
    }
    if !manifest.models.is_empty() {
      assert!(name.starts_with("ai-"), "the folder {name} holds a plugin of AI models, so it starts with `ai-`");
    }
    assert!(!manifest.files.is_empty(), "{name} lists no files to download");

    // Everything a contribution names can be downloaded.
    let named = manifest
      .models
      .iter()
      .flat_map(|model| [&model.model, &model.manifest])
      .chain(manifest.scripts.iter().map(|script| &script.entry))
      .chain(manifest.buttons.iter().map(|button| &button.entry))
      .chain(manifest.controls.iter().map(|control| &control.entry));
    for file in named {
      assert!(manifest.files.iter().any(|listed| &listed.path == file), "{name} names {file} but does not list it in `files`");
    }

    for listed in &manifest.files {
      let path = dir.join(&listed.path);
      if !path.is_file() {
        // A file too big for git (LaMa's) is downloaded, not committed.
        // The scripts of the app's plugins are built from their source (`node scripts/build-plugins.mjs`), so a checkout that has not
        // built them lacks them; when they are built, their hashes are checked below.
        assert!(
          listed.path.ends_with(".onnx") || listed.path.ends_with(".js"),
          "{name}: {} is not in the plugin's folder",
          listed.path
        );
        continue;
      }
      assert_eq!(hash(&path), listed.sha256, "{name}: {} is not the file the plugin.yml lists", listed.path);
    }
  }
}
