import { createImagePickerStyles } from '@/src/components/image-picker-styles';
import { useTheme } from '@/src/lib/ui/theme';
import { useMemo, useState } from 'react';
import { FlatList, Image, Modal, Pressable, Text, View } from 'react-native';
import type { PickedImage } from './file-picker';

type Props = {
  visible: boolean;
  multiple: boolean;
  /** The images a plugin ships, which are the choices. */
  images: PickedImage[];
  /** Shows a button that closes this and opens the device's file chooser instead. */
  onBrowseDevice?: () => void;
  /** Shows a button that closes this and opens the grid of saved projects instead. */
  onBrowseProjects?: () => void;
  onPick: (images: PickedImage[]) => void;
  onClose: () => void;
};

/** A grid of the images a plugin ships. They are read in place, so nothing is copied. */
export function AssetImagePicker({ visible, multiple, images, onBrowseDevice, onBrowseProjects, onPick, onClose }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => createImagePickerStyles(colors), [colors]);
  const [chosen, setChosen] = useState<string[]>([]);

  const close = () => {
    setChosen([]);
    onClose();
  };
  const finish = (picked: PickedImage[]) => {
    close();
    if (picked.length > 0) onPick(picked);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.backdrop}>
        <View style={styles.dialog}>
          <View style={styles.header}>
            <Text style={styles.title}>Plugin images</Text>
            <Pressable accessibilityLabel="Cancel choosing a plugin image" onPress={close}>
              <Text style={styles.cancel}>Cancel</Text>
            </Pressable>
          </View>
          {onBrowseProjects ? (
            <Pressable accessibilityRole="button" style={styles.browse} onPress={() => { close(); onBrowseProjects(); }}>
              <Text style={styles.browseText}>Choose from projects</Text>
            </Pressable>
          ) : null}
          {onBrowseDevice ? (
            <Pressable accessibilityRole="button" style={styles.browse} onPress={() => { close(); onBrowseDevice(); }}>
              <Text style={styles.browseText}>Browse files on this device</Text>
            </Pressable>
          ) : null}
          <FlatList
            style={styles.grid}
            data={images}
            numColumns={3}
            keyExtractor={image => image.uri}
            columnWrapperStyle={styles.gridRow}
            ListEmptyComponent={<Text style={styles.empty}>This plugin has no images.</Text>}
            renderItem={({ item }) => {
              const index = chosen.indexOf(item.uri);
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={item.name}
                  accessibilityState={{ selected: index >= 0 }}
                  style={[styles.cell, index >= 0 && styles.cellChosen]}
                  onPress={() => {
                    if (!multiple) return finish([item]);
                    setChosen(old => (old.includes(item.uri) ? old.filter(uri => uri !== item.uri) : [...old, item.uri]));
                  }}
                >
                  <Image source={{ uri: item.uri }} style={styles.thumb} resizeMode="contain" />
                  {index >= 0 ? <Text style={styles.badge}>{index + 1}</Text> : null}
                </Pressable>
              );
            }}
          />
          {multiple ? (
            <Pressable
              disabled={chosen.length === 0}
              style={[styles.primary, chosen.length === 0 && styles.disabled]}
              onPress={() => finish(chosen.flatMap(uri => images.filter(image => image.uri === uri)))}
            >
              <Text style={styles.primaryText}>{chosen.length === 0 ? 'Choose images' : `Add ${chosen.length}`}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
