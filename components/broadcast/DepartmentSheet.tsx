import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { Sheet } from '@/components/ui/sheet';
import { TextField } from '@/components/ui/text-field';
import { AppFonts } from '@/constants/fonts';
import { TEXT } from '@/constants/text';
import { type AppColors, useColors, useThemedStyles } from '@/constants/theme';
import type { BroadcastDepartment } from '@/services/broadcastService';
import { DEPARTMENTS_MAX } from '@/utils/broadcast-validate';
import { fill } from '@/utils/text-template';

type Props = {
  visible: boolean;
  onClose: () => void;
  options: BroadcastDepartment[];
  selected: BroadcastDepartment[];
  onChange: (next: BroadcastDepartment[]) => void;
};

/**
 * Pick several work groups. SelectSheet closes on every tap, which is right for
 * one choice and wrong for many, so this keeps the sheet open until "เสร็จ".
 */
export function DepartmentSheet({ visible, onClose, options, selected, onChange }: Props) {
  const c = useColors();
  const styles = useThemedStyles(makeStyles);
  const [query, setQuery] = useState('');
  const chosen = useMemo(() => new Set(selected.map((d) => d.dept_id)), [selected]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((d) => d.name.toLowerCase().includes(q) || d.dept_id.toLowerCase().includes(q));
  }, [options, query]);

  const full = selected.length >= DEPARTMENTS_MAX;

  const toggle = (dept: BroadcastDepartment) => {
    if (chosen.has(dept.dept_id)) onChange(selected.filter((d) => d.dept_id !== dept.dept_id));
    else if (!full) onChange([...selected, dept]);
  };

  const close = () => {
    setQuery('');
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={close} title={TEXT.BROADCAST_DEPT_PICK}>
      <TextField
        value={query}
        onChangeText={setQuery}
        placeholder={TEXT.BROADCAST_DEPT_SEARCH}
        autoCorrect={false}
        autoCapitalize="none"
      />
      {full ? <ThemedText style={styles.limit}>{fill(TEXT.BROADCAST_DEPT_MAX, { n: DEPARTMENTS_MAX })}</ThemedText> : null}

      {shown.length === 0 ? (
        <ThemedText style={styles.empty}>{TEXT.BROADCAST_DEPT_EMPTY}</ThemedText>
      ) : (
        shown.map((dept) => {
          const active = chosen.has(dept.dept_id);
          const blocked = !active && full;
          return (
            <Pressable
              key={dept.dept_id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: active, disabled: blocked }}
              disabled={blocked}
              onPress={() => toggle(dept)}
              style={[styles.row, blocked && styles.rowBlocked]}
            >
              <View style={[styles.box, active && styles.boxOn]}>
                {active ? <IconSymbol name="checkmark" size={14} color={c.textOnPrimary} /> : null}
              </View>
              <ThemedText style={styles.name} numberOfLines={3}>
                {dept.name}
              </ThemedText>
              <ThemedText style={styles.people}>{fill(TEXT.BROADCAST_DEPT_PEOPLE, { n: dept.people })}</ThemedText>
            </Pressable>
          );
        })
      )}

      <Button title={TEXT.BROADCAST_DEPT_DONE} onPress={close} fullWidth style={styles.done} />
    </Sheet>
  );
}

const makeStyles = (c: AppColors) =>
  StyleSheet.create({
    limit: { fontSize: 13, lineHeight: 18, color: c.dangerOnSoft, marginTop: 8 },
    empty: { fontSize: 14, color: c.textMuted, paddingVertical: 16, textAlign: 'center' },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: 48,
      paddingVertical: 8,
    },
    rowBlocked: { opacity: 0.45 },
    box: {
      width: 22,
      height: 22,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: c.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    boxOn: { backgroundColor: c.primary, borderColor: c.primary },
    name: { flex: 1, fontSize: 15, lineHeight: 22, color: c.text },
    people: { fontSize: 13, color: c.textMuted, fontFamily: AppFonts.psuRegular },
    done: { marginTop: 12 },
  });
