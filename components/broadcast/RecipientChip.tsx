import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { AppFonts } from '@/constants/fonts';
import { TEXT } from '@/constants/text';
import { type AppColors, useColors, useThemedStyles } from '@/constants/theme';

type Props = {
  label: string;
  /** A short second line, e.g. the person's work group. */
  detail?: string;
  /** Shown as a warning badge: this person's push cannot be delivered (D8). */
  noDevice?: boolean;
  onRemove: () => void;
  removeA11yLabel: string;
};

/** One chosen recipient (a person or a work group) with an x to take it back out. */
export function RecipientChip({ label, detail, noDevice, onRemove, removeA11yLabel }: Props) {
  const c = useColors();
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.chip}>
      <View style={styles.text}>
        <ThemedText style={styles.label} numberOfLines={2}>
          {label}
        </ThemedText>
        {detail ? (
          <ThemedText style={styles.detail} numberOfLines={1}>
            {detail}
          </ThemedText>
        ) : null}
        {noDevice ? (
          <View style={styles.badge}>
            <IconSymbol name="exclamationmark.triangle.fill" size={12} color={c.warningOnSoft} />
            <ThemedText style={styles.badgeText}>{TEXT.BROADCAST_NO_DEVICE_BADGE}</ThemedText>
          </View>
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={removeA11yLabel}
        hitSlop={6}
        onPress={onRemove}
        style={styles.remove}
      >
        <IconSymbol name="xmark" size={16} color={c.textMuted} />
      </Pressable>
    </View>
  );
}

const makeStyles = (c: AppColors) =>
  StyleSheet.create({
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      maxWidth: '100%',
      gap: 4,
      minHeight: 40,
      paddingLeft: 12,
      paddingRight: 4,
      paddingVertical: 4,
      borderRadius: 20,
      backgroundColor: c.primarySoft,
    },
    text: { flexShrink: 1, gap: 2 },
    label: { fontSize: 14, lineHeight: 20, color: c.text, fontFamily: AppFonts.psuBold },
    detail: { fontSize: 12, lineHeight: 16, color: c.textMuted },
    badge: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 4,
      paddingHorizontal: 8,
      borderRadius: 10,
      backgroundColor: c.warningSoft,
    },
    badgeText: { fontSize: 12, lineHeight: 18, color: c.warningOnSoft, fontFamily: AppFonts.psuBold },
    remove: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  });
