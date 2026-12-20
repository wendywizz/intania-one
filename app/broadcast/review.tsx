import { type Href, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';

import { PushPreviewCard } from '@/components/broadcast/PushPreviewCard';
import { ErrorState } from '@/components/error-state';
import { FloatingActionBar } from '@/components/floating-action-bar';
import { NavTopBar } from '@/components/nav-top-bar';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { useToast } from '@/components/toast-provider';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { TextField } from '@/components/ui/text-field';
import { AppFonts } from '@/constants/fonts';
import { TEXT } from '@/constants/text';
import { type AppColors, useColors, useThemedStyles } from '@/constants/theme';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import {
  type BroadcastPreview,
  BroadcastError,
  createCampaign,
  previewCampaign,
  sendTestBroadcast,
} from '@/services/broadcastService';
import { audienceLabel, timeLabel } from '@/utils/broadcast-format';
import {
  buildConfirmation,
  createSendSession,
  needsConfirmDialog,
  needsSensitiveAck,
  previewUsable,
  typedCountMatches,
} from '@/utils/broadcast-confirm';
import { type BroadcastDraft, clearHeldDraft, getHeldDraft, setHeldDraft } from '@/utils/broadcast-draft';
import { setPendingUndo } from '@/utils/broadcast-undo';
import { UNDO_SECONDS, buildCampaignRequest, linkLabel } from '@/utils/broadcast-validate';
import { fill } from '@/utils/text-template';

/** The wording of a failed call; a network failure has no Thai text of its own. */
function messageOf(error: unknown): string {
  if (error instanceof BroadcastError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return TEXT.BROADCAST_ERROR_SERVER;
}

function audienceText(draft: BroadcastDraft): string {
  const type = audienceLabel(draft.audienceType);
  if (draft.audienceType === 'department') {
    return `${type} · ${fill(TEXT.BROADCAST_REVIEW_DEPTS, { n: draft.departments.length })}`;
  }
  if (draft.audienceType === 'individuals') {
    return `${type} · ${fill(TEXT.BROADCAST_REVIEW_PEOPLE, { n: draft.people.length })}`;
  }
  return type;
}

export default function BroadcastReviewScreen() {
  const c = useColors();
  const styles = useThemedStyles(makeStyles);
  const { isDarkMode } = useTheme();
  const { user } = useAuth();
  const { showToast } = useToast();

  // The draft compose is holding. Read once: this screen never edits it.
  const [draft] = useState<BroadcastDraft | null>(() => getHeldDraft());
  const [preview, setPreview] = useState<BroadcastPreview | null>(() =>
    draft && previewUsable(draft.preview, new Date()) ? (draft.preview ?? null) : null,
  );
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [sending, setSending] = useState(false);
  const [testing, setTesting] = useState(false);
  const testingNow = useRef(false);

  // One key for this screen: every retry of "confirm" replays the same request.
  const session = useRef(createSendSession()).current;

  // The held preview may be missing (compose sent the draft on before the count came back) or its token about to lapse.
  useEffect(() => {
    if (!draft || preview) return undefined;
    let alive = true;
    setPreviewError(null);
    previewCampaign(buildCampaignRequest(draft))
      .then((result) => {
        if (!alive) return;
        setPreview(result);
        setHeldDraft({ ...draft, preview: result });
      })
      .catch((error: unknown) => {
        if (alive) setPreviewError(messageOf(error));
      });
    return () => {
      alive = false;
    };
  }, [draft, preview, retryTick]);

  const goBackToEdit = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/broadcast/compose' as Href);
  }, []);

  const onTest = useCallback(async () => {
    if (!draft || testingNow.current) return;
    testingNow.current = true;
    setTesting(true);
    try {
      const request = buildCampaignRequest(draft);
      const { devices } = await sendTestBroadcast({
        title: request.title,
        body: request.body,
        ...(request.link ? { link: request.link } : {}),
      });
      if (devices > 0) showToast(fill(TEXT.BROADCAST_TEST_SENT, { n: devices }), 'success');
      else showToast(TEXT.BROADCAST_TEST_NO_DEVICE, 'error');
    } catch (error) {
      showToast(messageOf(error), 'error');
    } finally {
      testingNow.current = false;
      setTesting(false);
    }
  }, [draft, showToast]);

  const send = useCallback(async () => {
    if (!draft || !preview || session.busy) return;
    // The token may have lapsed while this screen sat open: count again rather than send a token the server refuses.
    if (!previewUsable(preview, new Date())) {
      setDialogOpen(false);
      setPreview(null);
      return;
    }
    const request = buildCampaignRequest(draft);
    const confirmation = buildConfirmation(preview, typed);
    setSending(true);
    try {
      const outcome = await session.run((key) => createCampaign(request, confirmation, key));
      if (!outcome.ran) return;
      const created = outcome.value;
      setDialogOpen(false);
      clearHeldDraft();
      if (created.send_mode === 'now') {
        // The list shows "ส่งแล้ว · เลิกทำ" for the window; cancel is only possible until the cron claims it.
        setPendingUndo(created.id, created.undo_seconds > 0 ? created.undo_seconds : UNDO_SECONDS);
      } else {
        showToast(TEXT.BROADCAST_CREATED_SCHEDULED, 'success');
      }
      router.dismissTo('/broadcast' as Href);
    } catch (error) {
      setDialogOpen(false);
      showToast(messageOf(error), 'error');
      // 400 = the count or token no longer fits what the server sees: back to compose to count again.
      if (error instanceof BroadcastError && error.status === 400) goBackToEdit();
    } finally {
      setSending(false);
    }
  }, [draft, preview, typed, session, showToast, goBackToEdit]);

  const onSendPress = () => {
    if (!preview || sending) return;
    if (needsConfirmDialog(preview)) {
      setTyped('');
      setDialogOpen(true);
      return;
    }
    void send();
  };

  if (!draft) {
    return (
      <ThemedView style={styles.container}>
        <StatusBar style={isDarkMode ? 'light' : 'dark'} />
        <NavTopBar title={TEXT.BROADCAST_REVIEW_TITLE} backHref={'/broadcast' as Href} />
        <ErrorState
          variant="empty"
          message={TEXT.BROADCAST_REVIEW_NO_DRAFT}
          onRetry={() => router.replace('/broadcast/compose' as Href)}
        />
      </ThemedView>
    );
  }

  const request = buildCampaignRequest(draft);
  const typedOk = !!preview && (!preview.requiresTypedCount || typedCountMatches(typed, preview.recipients));
  const rounds = preview?.rounds ?? [];

  return (
    <ThemedView style={styles.container}>
      <StatusBar style={isDarkMode ? 'light' : 'dark'} />
      <NavTopBar title={TEXT.BROADCAST_REVIEW_TITLE} backHref={'/broadcast/compose' as Href} />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.section}>
          <ThemedText style={styles.heading}>{TEXT.BROADCAST_PUSH_PREVIEW_LABEL}</ThemedText>
          <PushPreviewCard title={request.title} body={request.body} sender={user?.name} />
        </View>

        <View style={styles.summary}>
          <Row label={TEXT.BROADCAST_REVIEW_AUDIENCE} value={audienceText(draft)} styles={styles} />
          {preview ? (
            <ThemedText style={styles.counts}>
              {fill(TEXT.BROADCAST_REVIEW_COUNTS, { n: preview.recipients, d: preview.devices })}
            </ThemedText>
          ) : previewError ? (
            <ThemedText style={styles.error} onPress={() => setRetryTick((t) => t + 1)}>
              {previewError} · {TEXT.BROADCAST_RECIPIENTS_FAILED}
            </ThemedText>
          ) : (
            <View style={styles.inline}>
              <ActivityIndicator size="small" color={c.primary} />
              <ThemedText style={styles.muted}>{TEXT.BROADCAST_REVIEW_LOADING}</ThemedText>
            </View>
          )}
          <Row
            label={TEXT.BROADCAST_REVIEW_WHEN}
            value={
              rounds.length > 0 && draft.sendMode === 'scheduled'
                ? rounds.map((r) => fill(TEXT.BROADCAST_REVIEW_ROUND, { n: r.seq + 1, time: timeLabel(r.scheduled_at) })).join('\n')
                : draft.sendMode === 'now'
                  ? TEXT.BROADCAST_REVIEW_WHEN_NOW
                  : timeLabel(request.scheduled_at ?? '')
            }
            styles={styles}
          />
          {draft.sendMode === 'now' && rounds.length > 1 ? (
            <ThemedText style={styles.muted}>
              {rounds
                .slice(1)
                .map((r) => fill(TEXT.BROADCAST_REVIEW_ROUND, { n: r.seq + 1, time: timeLabel(r.scheduled_at) }))
                .join('\n')}
            </ThemedText>
          ) : null}
          {request.link ? <Row label={TEXT.BROADCAST_REVIEW_LINK} value={linkLabel(request.link)} styles={styles} /> : null}
        </View>

        {preview?.warnings.map((w) => (
          <View key={w.code} style={styles.warning}>
            <ThemedText style={styles.warningText}>
              {w.message ??
                (w.code === 'NO_DEVICE'
                  ? fill(TEXT.BROADCAST_WARN_NO_DEVICE, { n: w.n ?? preview.noDevice })
                  : w.code === 'SENSITIVE_TEXT'
                    ? TEXT.BROADCAST_WARN_SENSITIVE
                    : '')}
            </ThemedText>
          </View>
        ))}

        <Button
          title={TEXT.BROADCAST_SEND_TEST}
          variant="secondary"
          onPress={() => void onTest()}
          loading={testing}
          disabled={sending}
          fullWidth
        />
        <Button title={TEXT.BROADCAST_REVIEW_BACK} variant="ghost" onPress={goBackToEdit} disabled={sending} fullWidth />
      </ScrollView>

      <FloatingActionBar>
        <Button
          title={draft.sendMode === 'now' ? TEXT.BROADCAST_SEND_CONFIRM : TEXT.BROADCAST_SEND_SCHEDULE_CONFIRM}
          onPress={onSendPress}
          disabled={!preview || sending}
          loading={sending && !dialogOpen}
          fullWidth
          size="lg"
        />
      </FloatingActionBar>

      <ConfirmDialog
        visible={dialogOpen}
        title={TEXT.BROADCAST_CONFIRM_TITLE}
        message={preview ? fill(TEXT.BROADCAST_CONFIRM_MESSAGE, { n: preview.recipients }) : undefined}
        confirmLabel={TEXT.BROADCAST_SEND_CONFIRM}
        onConfirm={() => void send()}
        onCancel={() => setDialogOpen(false)}
        loading={sending}
        confirmDisabled={!typedOk}
        icon="exclamationmark.triangle.fill"
      >
        {preview && needsSensitiveAck(preview) ? (
          <ThemedText style={styles.warningText}>{TEXT.BROADCAST_WARN_SENSITIVE}</ThemedText>
        ) : null}
        {preview?.requiresTypedCount ? (
          <View style={styles.typed}>
            <ThemedText style={styles.muted}>{fill(TEXT.BROADCAST_CONFIRM_TYPE_COUNT, { n: preview.recipients })}</ThemedText>
            <TextField
              value={typed}
              onChangeText={setTyped}
              placeholder={TEXT.BROADCAST_CONFIRM_COUNT_PLACEHOLDER}
              keyboardType="number-pad"
              maxLength={9}
              accessibilityLabel={TEXT.BROADCAST_CONFIRM_COUNT_PLACEHOLDER}
              error={typed.length > 0 && !typedOk ? TEXT.BROADCAST_CONFIRM_COUNT_WRONG : undefined}
              autoFocus
            />
          </View>
        ) : null}
      </ConfirmDialog>
    </ThemedView>
  );
}

function Row({ label, value, styles }: { label: string; value: string; styles: ReturnType<typeof makeStyles> }) {
  return (
    <View style={styles.row}>
      <ThemedText style={styles.rowLabel}>{label}</ThemedText>
      <ThemedText style={styles.rowValue}>{value}</ThemedText>
    </View>
  );
}

const makeStyles = (c: AppColors) =>
  StyleSheet.create({
    container: { flex: 1 },
    content: { padding: 16, gap: 16, paddingBottom: 120 },
    section: { gap: 8 },
    heading: { fontSize: 16, lineHeight: 24, color: c.text, fontFamily: AppFonts.psuBold },
    summary: { gap: 8, padding: 14, borderRadius: 12, backgroundColor: c.primarySoft },
    row: { gap: 2 },
    rowLabel: { fontSize: 13, lineHeight: 18, color: c.textMuted },
    rowValue: { fontSize: 15, lineHeight: 22, color: c.text },
    counts: { fontSize: 18, lineHeight: 26, color: c.text, fontFamily: AppFonts.psuBold },
    muted: { fontSize: 13, lineHeight: 20, color: c.textMuted },
    error: { fontSize: 13, lineHeight: 20, color: c.dangerOnSoft },
    inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    warning: { padding: 12, borderRadius: 10, backgroundColor: c.warningSoft },
    warningText: { fontSize: 13, lineHeight: 20, color: c.warningOnSoft },
    typed: { alignSelf: 'stretch', gap: 6 },
  });
