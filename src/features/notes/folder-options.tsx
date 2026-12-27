import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { palettes } from '../../theme/palette';
import type { NoteFolder } from './note';

export type FolderFilter = string | null | undefined;

export function folderLabel(folders: NoteFolder[], id: FolderFilter) {
  if (id === undefined) return 'All notes';
  return folders.find((folder) => folder.id === id)?.name ?? 'Unfiled';
}

export function FolderOptions({ folders, selected, onSelect, colors, includeAll = false, disabled = false }: {
  folders: NoteFolder[];
  selected: FolderFilter;
  onSelect: (id: FolderFilter) => void;
  colors: typeof palettes.ink;
  includeAll?: boolean;
  disabled?: boolean;
}) {
  const options: { id: FolderFilter; name: string }[] = [{ id: null, name: 'Unfiled' }, ...folders];
  if (includeAll) options.unshift({ id: undefined, name: 'All notes' });

  return (
    <View accessibilityRole="radiogroup">
      {options.map(({ id, name }) => {
        const checked = id === selected;
        const key = id == null ? name : 'folder-' + id;
        return (
          <Pressable key={key} accessibilityRole="radio" accessibilityLabel={name} accessibilityState={{ checked }}
            disabled={disabled} onPress={() => onSelect(id)} style={({ pressed }) => [styles.option, {
              backgroundColor: pressed || checked ? colors.currentDay : colors.surface, borderColor: colors.border,
            }]}>
            <Text style={[styles.label, { color: colors.text }]}>{name}</Text>
            {checked && <Text accessible={false} aria-hidden style={{ color: colors.text }}>✓</Text>}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  option: {
    minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8,
  },
  label: { fontSize: 15, flexShrink: 1 },
});
