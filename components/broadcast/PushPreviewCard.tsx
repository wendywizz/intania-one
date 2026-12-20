import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { AppFonts } from '@/constants/fonts';
import { TEXT } from '@/constants/text';
import { type AppColors, useThemedStyles } from '@/constants/theme';

type Props = {
  title: string;
  body: string;
  /** Who the announcement is from, shown the way the OS shows the sending app. */
  sender?: string;
};

/** The announcement drawn like the notification the OS will show, so the sender sees what lands. */
export function PushPreviewCard({ title, body, sender }: Props) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View
      style={styles.card}
      accessible
      accessibilityLabel={`${TEXT.BROADCAST_PUSH_PREVIEW_LABEL}: ${title}. ${body}`}
    >
      <View style={styles.head}>
        <View style={styles.icon} />
        <ThemedText style={styles.app} numberOfLines={1}>
          {['Intania One', sender].filter(Boolean).join(' · ')}
        </ThemedText>
        <ThemedText style={styles.when}>{TEXT.BROADCAST_PUSH_NOW}</ThemedText>
      </View>
      <ThemedText style={styles.title} numberOfLines={2}>
        {title}
      </ThemedText>
      <ThemedText style={styles.body} numberOfLines={4}>
        {body}
      </ThemedText>
    </View>
  );
}

const makeStyles = (c: AppColors) =>
  StyleSheet.create({
    card: {
      gap: 4,
      padding: 14,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      backgroundColor: c.surfaceAlt,
    },
    head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
    icon: { width: 20, height: 20, borderRadius: 5, backgroundColor: c.primary },
    app: { flex: 1, fontSize: 12, lineHeight: 16, color: c.textMuted },
    when: { fontSize: 12, lineHeight: 16, color: c.textMuted },
    title: { fontSize: 15, lineHeight: 22, color: c.text, fontFamily: AppFonts.psuBold },
    body: { fontSize: 14, lineHeight: 20, color: c.text },
  });
