import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { AppFonts } from '@/constants/fonts';
import { type AppColors, useThemedStyles } from '@/constants/theme';

export type SegmentedOption<T extends string> = { value: T; label: string; disabled?: boolean };

type Props<T extends string> = {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
};

/** A row of mutually exclusive choices, each at least 48pt tall (above the 44pt minimum). */
export function Segmented<T extends string>({ options, value, onChange }: Props<T>) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.row} accessibilityRole="radiogroup">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: active, disabled: !!option.disabled }}
            disabled={option.disabled}
            onPress={() => onChange(option.value)}
            style={[styles.segment, active && styles.on, option.disabled && styles.off]}
          >
            <ThemedText style={[styles.text, active && styles.textOn]} numberOfLines={2}>
              {option.label}
            </ThemedText>
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = (c: AppColors) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      backgroundColor: c.surfaceMuted,
      padding: 3,
      gap: 3,
    },
    // minHeight, not height: a large font grows the segment instead of clipping its label.
    segment: {
      flex: 1,
      minHeight: 48,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 6,
    },
    on: { backgroundColor: c.primary },
    off: { opacity: 0.4 },
    text: { fontSize: 14, lineHeight: 20, color: c.text, textAlign: 'center', fontFamily: AppFonts.psuBold },
    textOn: { color: c.textOnPrimary },
  });
