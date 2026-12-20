import { type Href, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AudiencePicker } from '@/components/broadcast/AudiencePicker';
import { Segmented } from '@/components/broadcast/Segmented';
import { DatePickerField } from '@/components/date-picker-field';
import { FloatingActionBar } from '@/components/floating-action-bar';
import { FORM_KEYBOARD_DISMISS_MODE, KeyboardAvoider } from '@/components/keyboard-avoider';
import { NavTopBar } from '@/components/nav-top-bar';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { TimePickerField } from '@/components/time-picker-field';
import { Button } from '@/components/ui/button';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { Sheet } from '@/components/ui/sheet';
import { TextField } from '@/components/ui/text-field';
import { AppFonts } from '@/constants/fonts';
import { TEXT } from '@/constants/text';
import { type AppColors, useColors, useThemedStyles } from '@/constants/theme';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import {
  type AudienceType,
  type BroadcastPreview,
  BroadcastError,
  peekBroadcastMe,
  previewCampaign,
  refreshBroadcastMe,
} from '@/services/broadcastService';
import {
  type BroadcastDraft,
  type PrefillParams,
  blankDraft,
  createDraftLeaveGuard,
  draftFromPrefill,
  hasPrefill,
  restoreHeldDraft,
  setHeldDraft,
} from '@/utils/broadcast-draft';
import {
  BODY_MAX,
  BROADCAST_LINK_CHOICES,
  REPEAT_MAX,
  SCHEDULE_MAX_DAYS,
  TITLE_MAX,
  buildCampaignRequest,
  clampText,
  formIssue,
  linkLabel,
  scheduleIssue,
  textLength,
} from '@/utils/broadcast-validate';
import { fill } from '@/utils/text-template';

/** Wait for a pause in editing before asking the server to count again. */
const PREVIEW_DEBOUNCE_MS = 700;
const REPEAT_HOURS_CHOICES = [6, 12, 24, 48];

type PreviewState =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; preview: BroadcastPreview }
  | { state: 'error'; message: string };

/** The date of `date` and the clock time of `time`, as one moment (phone's local zone). */
function combine(date: Date | null, time: Date | null): Date | null {
  if (!date || !time) return null;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes(), 0, 0);
}

export default function BroadcastComposeScreen() {
  const c = useColors();
  const styles = useThemedStyles(makeStyles);
  const { isDarkMode } = useTheme();
  const { user } = useAuth();
  const staffId = user?.staffId ?? '';
  const params = useLocalSearchParams<PrefillParams>();

  // Prefill (ticket 012) wins; otherwise come back to the draft the review step was holding.
  const [draft, setDraft] = useState<BroadcastDraft>(() =>
    hasPrefill(params) ? draftFromPrefill(params) : (restoreHeldDraft(new Date()) ?? blankDraft()),
  );
  const [schedDate, setSchedDate] = useState<Date | null>(draft.scheduledAt);
  const [schedTime, setSchedTime] = useState<Date | null>(draft.scheduledAt);
  const [canSendAll, setCanSendAll] = useState<boolean | null>(() =>
    staffId ? (peekBroadcastMe(staffId)?.canSendAll ?? null) : null,
  );
  const [linkOpen, setLinkOpen] = useState(false);
  const [preview, setPreview] = useState<PreviewState>({ state: 'idle' });
  const [retryTick, setRetryTick] = useState(0);
  const [now, setNow] = useState(() => new Date());

  // Backing out of compose drops the held draft; going on to review keeps it (review -> back must still edit it).
  const leaveGuard = useRef(createDraftLeaveGuard()).current;
  useFocusEffect(useCallback(() => leaveGuard.returned(), [leaveGuard]));
  useEffect(() => () => void leaveGuard.leave(), [leaveGuard]);

  const patch = useCallback((change: Partial<BroadcastDraft>) => setDraft((d) => ({ ...d, ...change })), []);

  // The draft the rest of the screen reads: the typed pieces of the time folded into one moment.
  const scheduledAt = combine(schedDate, schedTime);
  const current = useMemo<BroadcastDraft>(
    () => ({ ...draft, scheduledAt: draft.sendMode === 'scheduled' ? scheduledAt : null }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft, scheduledAt?.getTime()],
  );

  useEffect(() => {
    if (!staffId) return undefined;
    let alive = true;
    void refreshBroadcastMe(staffId).then((me) => {
      if (alive && me) setCanSendAll(me.canSendAll);
    });
    return () => {
      alive = false;
    };
  }, [staffId]);

  // A sender without the right to message everyone must not be left on it (e.g. from a prefill).
  useEffect(() => {
    if (canSendAll === false && draft.audienceType === 'all_devices') patch({ audienceType: 'department' });
  }, [canSendAll, draft.audienceType, patch]);

  // Keep "now" fresh so the 5-minute floor and quiet hours judge the real clock.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const issue = formIssue(current, now, canSendAll);
  const schedule = current.sendMode === 'scheduled' || current.repeat.enabled ? scheduleIssue(current, now) : null;
  const scheduleShown = schedule && (current.sendMode === 'now' || schedDate || schedTime) ? schedule : null;

  // ---- live recipient count ----
  const requestKey = issue ? null : JSON.stringify(buildCampaignRequest(current));
  const generation = useRef(0);
  useEffect(() => {
    const mine = ++generation.current;
    if (!requestKey) {
      setPreview({ state: 'idle' });
      return undefined;
    }
    setPreview({ state: 'loading' });
    const timer = setTimeout(() => {
      previewCampaign(JSON.parse(requestKey))
        .then((result) => {
          if (mine === generation.current) setPreview({ state: 'ready', preview: result });
        })
        .catch((error: unknown) => {
          if (mine !== generation.current) return;
          const message = error instanceof BroadcastError ? error.message : TEXT.BROADCAST_ERROR_SERVER;
          setPreview({ state: 'error', message });
        });
    }, PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [requestKey, retryTick]);

  const onNext = () => {
    const at = new Date();
    setNow(at);
    if (formIssue(current, at, canSendAll)) return;
    setHeldDraft({ ...current, preview: preview.state === 'ready' ? preview.preview : null });
    leaveGuard.forward();
    router.push('/broadcast/review' as Href);
  };

  const setAudienceType = (audienceType: AudienceType) => patch({ audienceType });

  const titleLength = textLength(draft.title);
  const bodyLength = textLength(draft.body);

  const recipientLine = () => {
    if (preview.state === 'ready') {
      const p = preview.preview;
      return (
        <>
          <ThemedText style={styles.recipients}>{fill(TEXT.BROADCAST_RECIPIENTS, { n: p.recipients })}</ThemedText>
          <ThemedText style={styles.muted}>{fill(TEXT.BROADCAST_RECIPIENTS_DEVICES, { n: p.devices })}</ThemedText>
          {p.warnings.map((w) => (
            <ThemedText key={w.code} style={styles.warning}>
              {w.message ?? (w.code === 'NO_DEVICE' ? fill(TEXT.BROADCAST_WARN_NO_DEVICE, { n: w.n ?? p.noDevice }) : '')}
            </ThemedText>
          ))}
        </>
      );
    }
    if (preview.state === 'loading') {
      return (
        <View style={styles.inline}>
          <ActivityIndicator size="small" color={c.primary} />
          <ThemedText style={styles.muted}>{TEXT.BROADCAST_RECIPIENTS_LOADING}</ThemedText>
        </View>
      );
    }
    if (preview.state === 'error') {
      return (
        <Pressable accessibilityRole="button" onPress={() => setRetryTick((t) => t + 1)} style={styles.retry}>
          <ThemedText style={styles.error}>{preview.message || TEXT.BROADCAST_RECIPIENTS_FAILED}</ThemedText>
          <ThemedText style={styles.link}>{TEXT.BROADCAST_RECIPIENTS_FAILED}</ThemedText>
        </Pressable>
      );
    }
    return <ThemedText style={styles.muted}>{TEXT.BROADCAST_RECIPIENTS_IDLE}</ThemedText>;
  };

  return (
    <ThemedView style={styles.container}>
      <StatusBar style={isDarkMode ? 'light' : 'dark'} />
      <NavTopBar title={TEXT.BROADCAST_COMPOSE_TITLE} backHref={'/broadcast' as Href} />
      <KeyboardAvoider>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={FORM_KEYBOARD_DISMISS_MODE}
        >
          {/* ---- text ---- */}
          <View style={styles.section}>
            <TextField
              label={TEXT.BROADCAST_FIELD_TITLE}
              value={draft.title}
              onChangeText={(v) => patch({ title: clampText(v, TITLE_MAX) })}
              placeholder={TEXT.BROADCAST_FIELD_TITLE_PLACEHOLDER}
              maxLength={TITLE_MAX * 2}
            />
            <ThemedText style={[styles.counter, titleLength >= TITLE_MAX && styles.counterFull]}>
              {titleLength}/{TITLE_MAX}
            </ThemedText>
            <TextField
              label={TEXT.BROADCAST_FIELD_BODY}
              value={draft.body}
              onChangeText={(v) => patch({ body: clampText(v, BODY_MAX) })}
              placeholder={TEXT.BROADCAST_FIELD_BODY_PLACEHOLDER}
              multiline
              textAlignVertical="top"
              containerStyle={styles.bodyField}
            />
            <ThemedText style={[styles.counter, bodyLength >= BODY_MAX && styles.counterFull]}>
              {bodyLength}/{BODY_MAX}
            </ThemedText>
            <View style={styles.privacy}>
              <IconSymbol name="exclamationmark.triangle.fill" size={16} color={c.warningOnSoft} />
              <ThemedText style={styles.privacyText}>{TEXT.BROADCAST_PRIVACY_WARNING}</ThemedText>
            </View>
          </View>

          {/* ---- audience ---- */}
          <View style={styles.section}>
            <ThemedText style={styles.heading}>{TEXT.BROADCAST_SECTION_AUDIENCE}</ThemedText>
            <AudiencePicker
              audienceType={draft.audienceType}
              onAudienceTypeChange={setAudienceType}
              canSendAll={canSendAll}
              departments={draft.departments}
              onDepartmentsChange={(departments) => patch({ departments })}
              people={draft.people}
              onPeopleChange={(people) => patch({ people })}
            />
          </View>

          {/* ---- link ---- */}
          <View style={styles.section}>
            <ThemedText style={styles.heading}>{TEXT.BROADCAST_LINK_LABEL}</ThemedText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={TEXT.BROADCAST_LINK_LABEL}
              onPress={() => setLinkOpen(true)}
              style={styles.select}
            >
              <ThemedText style={styles.selectText} numberOfLines={2}>
                {draft.link ? linkLabel(draft.link) : TEXT.BROADCAST_LINK_NONE}
              </ThemedText>
              <IconSymbol name="chevron.down" size={16} color={c.textMuted} />
            </Pressable>
            <ThemedText style={styles.muted}>{TEXT.BROADCAST_LINK_HELP}</ThemedText>
          </View>

          {/* ---- time ---- */}
          <View style={styles.section}>
            <ThemedText style={styles.heading}>{TEXT.BROADCAST_SECTION_TIME}</ThemedText>
            <Segmented
              value={draft.sendMode}
              onChange={(sendMode) => patch({ sendMode })}
              options={[
                { value: 'now', label: TEXT.BROADCAST_SEND_NOW },
                { value: 'scheduled', label: TEXT.BROADCAST_SEND_LATER },
              ]}
            />
            {draft.sendMode === 'now' ? (
              <ThemedText style={styles.muted}>{TEXT.BROADCAST_SEND_NOW_HINT}</ThemedText>
            ) : (
              <View style={styles.pickers}>
                <View style={styles.pickerCell}>
                  <DatePickerField
                    label={TEXT.BROADCAST_DATE}
                    value={schedDate}
                    minimumDate={now}
                    maximumDate={new Date(now.getTime() + SCHEDULE_MAX_DAYS * 24 * 3600 * 1000)}
                    hasError={!!scheduleShown}
                    onChange={setSchedDate}
                  />
                </View>
                <View style={styles.pickerCell}>
                  <TimePickerField
                    label={TEXT.BROADCAST_TIME}
                    value={schedTime}
                    hasError={!!scheduleShown}
                    onChange={setSchedTime}
                  />
                </View>
              </View>
            )}

            {/* repeat (D18: at most 3 sends in all) */}
            <ThemedText style={styles.subheading}>{TEXT.BROADCAST_REPEAT_LABEL}</ThemedText>
            <Segmented
              value={draft.repeat.enabled ? 'on' : 'off'}
              onChange={(v) => patch({ repeat: { ...draft.repeat, enabled: v === 'on' } })}
              options={[
                { value: 'off', label: TEXT.BROADCAST_REPEAT_OFF },
                { value: 'on', label: TEXT.BROADCAST_REPEAT_ON },
              ]}
            />
            {draft.repeat.enabled ? (
              <View style={styles.repeatBlock}>
                <ThemedText style={styles.muted}>{TEXT.BROADCAST_REPEAT_EVERY}</ThemedText>
                <Segmented
                  value={String(draft.repeat.everyHours)}
                  onChange={(v) => patch({ repeat: { ...draft.repeat, everyHours: Number(v) } })}
                  options={REPEAT_HOURS_CHOICES.map((n) => ({ value: String(n), label: `${n}` }))}
                />
                <ThemedText style={styles.muted}>{TEXT.BROADCAST_REPEAT_COUNT}</ThemedText>
                <Segmented
                  value={String(draft.repeat.count)}
                  onChange={(v) => patch({ repeat: { ...draft.repeat, count: Number(v) } })}
                  options={Array.from({ length: REPEAT_MAX }, (_, i) => ({
                    value: String(i + 1),
                    label: fill(TEXT.BROADCAST_REPEAT_COUNT_OPTION, { n: i + 1 }),
                  }))}
                />
                <ThemedText style={styles.muted}>{TEXT.BROADCAST_REPEAT_HINT}</ThemedText>
              </View>
            ) : null}

            {scheduleShown ? <ThemedText style={styles.error}>{scheduleShown.message}</ThemedText> : null}
          </View>

          {/* ---- live count ---- */}
          <View style={styles.summary} accessibilityLiveRegion="polite">
            {recipientLine()}
          </View>
        </ScrollView>

        <FloatingActionBar>
          <Button title={TEXT.BROADCAST_NEXT} onPress={onNext} disabled={!!issue} fullWidth size="lg" />
        </FloatingActionBar>
      </KeyboardAvoider>

      <Sheet visible={linkOpen} onClose={() => setLinkOpen(false)} title={TEXT.BROADCAST_LINK_SHEET_TITLE}>
        {[null, ...BROADCAST_LINK_CHOICES].map((path) => {
          const active = (draft.link ?? null) === path;
          return (
            <Pressable
              key={path ?? 'none'}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              onPress={() => {
                patch({ link: path });
                setLinkOpen(false);
              }}
              style={styles.option}
            >
              <ThemedText style={[styles.optionText, active && styles.optionOn]}>
                {path ? linkLabel(path) : TEXT.BROADCAST_LINK_NONE}
              </ThemedText>
              {active ? <IconSymbol name="checkmark" size={18} color={c.primary} /> : null}
            </Pressable>
          );
        })}
      </Sheet>
    </ThemedView>
  );
}

const makeStyles = (c: AppColors) =>
  StyleSheet.create({
    container: { flex: 1 },
    content: { padding: 16, gap: 20, paddingBottom: 32 },
    section: { gap: 8 },
    heading: { fontSize: 16, lineHeight: 24, color: c.text, fontFamily: AppFonts.psuBold },
    subheading: { fontSize: 14, lineHeight: 20, color: c.text, fontFamily: AppFonts.psuBold, marginTop: 8 },
    bodyField: { minHeight: 120 },
    counter: { alignSelf: 'flex-end', fontSize: 12, lineHeight: 16, color: c.textMuted },
    counterFull: { color: c.dangerOnSoft, fontFamily: AppFonts.psuBold },
    privacy: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      padding: 10,
      borderRadius: 10,
      backgroundColor: c.warningSoft,
    },
    privacyText: { flex: 1, fontSize: 13, lineHeight: 20, color: c.warningOnSoft },
    muted: { fontSize: 13, lineHeight: 20, color: c.textMuted },
    error: { fontSize: 13, lineHeight: 20, color: c.dangerOnSoft },
    warning: { fontSize: 13, lineHeight: 20, color: c.warningOnSoft },
    link: { fontSize: 13, lineHeight: 20, color: c.primary, fontFamily: AppFonts.psuBold },
    select: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      minHeight: 48,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      backgroundColor: c.surface,
    },
    selectText: { flex: 1, fontSize: 15, lineHeight: 22, color: c.text },
    pickers: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    pickerCell: { flexGrow: 1, flexBasis: 140 },
    repeatBlock: { gap: 8 },
    summary: {
      gap: 4,
      padding: 14,
      borderRadius: 12,
      backgroundColor: c.primarySoft,
    },
    recipients: { fontSize: 18, lineHeight: 26, color: c.text, fontFamily: AppFonts.psuBold },
    inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    retry: { minHeight: 44, justifyContent: 'center', gap: 2 },
    option: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingVertical: 8 },
    optionText: { flex: 1, fontSize: 15, lineHeight: 22, color: c.text },
    optionOn: { color: c.primary, fontFamily: AppFonts.psuBold },
  });
