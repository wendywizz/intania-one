import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { DepartmentSheet } from '@/components/broadcast/DepartmentSheet';
import { PeoplePicker } from '@/components/broadcast/PeoplePicker';
import { Segmented, type SegmentedOption } from '@/components/broadcast/Segmented';
import { RecipientChip } from '@/components/broadcast/RecipientChip';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { AppFonts } from '@/constants/fonts';
import { TEXT } from '@/constants/text';
import { type AppColors, useThemedStyles } from '@/constants/theme';
import {
  type AudienceType,
  type BroadcastDepartment,
  type BroadcastPerson,
  getDepartments,
} from '@/services/broadcastService';
import { fill } from '@/utils/text-template';

type Props = {
  audienceType: AudienceType;
  onAudienceTypeChange: (next: AudienceType) => void;
  /** null while /me has not answered: the server still decides, so nothing is blocked yet. */
  canSendAll: boolean | null;
  departments: BroadcastDepartment[];
  onDepartmentsChange: (next: BroadcastDepartment[]) => void;
  people: BroadcastPerson[];
  onPeopleChange: (next: BroadcastPerson[]) => void;
};

type DeptList = { state: 'loading' | 'ready' | 'error'; items: BroadcastDepartment[] };

/** Who receives it: ทุกคน / กลุ่มงาน / รายบุคคล, one at a time (D2). */
export function AudiencePicker({
  audienceType,
  onAudienceTypeChange,
  canSendAll,
  departments,
  onDepartmentsChange,
  people,
  onPeopleChange,
}: Props) {
  const styles = useThemedStyles(makeStyles);
  const [list, setList] = useState<DeptList | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const loadDepartments = useCallback(() => {
    setList({ state: 'loading', items: [] });
    getDepartments()
      .then((items) => setList({ state: 'ready', items }))
      .catch(() => setList({ state: 'error', items: [] }));
  }, []);

  useEffect(() => {
    if (audienceType === 'department' && list === null) loadDepartments();
  }, [audienceType, list, loadDepartments]);

  // A prefilled group only has its code; once the list is here give it its name and head count.
  useEffect(() => {
    if (list?.state !== 'ready' || departments.length === 0) return;
    const byId = new Map(list.items.map((d) => [d.dept_id, d]));
    const known = departments.filter((d) => byId.has(d.dept_id));
    if (known.length === departments.length && known.every((d) => d.name === byId.get(d.dept_id)?.name)) return;
    onDepartmentsChange(known.map((d) => byId.get(d.dept_id) as BroadcastDepartment));
  }, [list, departments, onDepartmentsChange]);

  const allDisabled = canSendAll === false;
  const segments: SegmentedOption<AudienceType>[] = [
    { value: 'all_devices', label: TEXT.BROADCAST_AUDIENCE_ALL, disabled: allDisabled },
    { value: 'department', label: TEXT.BROADCAST_SEG_DEPARTMENT },
    { value: 'individuals', label: TEXT.BROADCAST_SEG_INDIVIDUALS },
  ];

  return (
    <View style={styles.wrap}>
      <Segmented options={segments} value={audienceType} onChange={onAudienceTypeChange} />

      {allDisabled ? <ThemedText style={styles.note}>{TEXT.BROADCAST_ALL_DISABLED}</ThemedText> : null}

      {audienceType === 'all_devices' ? <ThemedText style={styles.hint}>{TEXT.BROADCAST_ALL_HINT}</ThemedText> : null}

      {audienceType === 'department' ? (
        <View style={styles.block}>
          {list?.state === 'error' ? (
            <Pressable accessibilityRole="button" onPress={loadDepartments} style={styles.retry}>
              <ThemedText style={styles.retryText}>{TEXT.BROADCAST_DEPT_LOAD_FAILED}</ThemedText>
            </Pressable>
          ) : list?.state === 'loading' || list === null ? (
            <ActivityIndicator style={styles.loading} />
          ) : (
            <>
              <Button
                title={TEXT.BROADCAST_DEPT_PICK}
                variant="secondary"
                icon="plus"
                onPress={() => setSheetOpen(true)}
              />
              <DepartmentSheet
                visible={sheetOpen}
                onClose={() => setSheetOpen(false)}
                options={list.items}
                selected={departments}
                onChange={onDepartmentsChange}
              />
            </>
          )}
          {departments.length > 0 ? (
            <View style={styles.chips}>
              {departments.map((dept) => (
                <RecipientChip
                  key={dept.dept_id}
                  label={dept.name}
                  detail={dept.people > 0 ? fill(TEXT.BROADCAST_DEPT_PEOPLE, { n: dept.people }) : undefined}
                  removeA11yLabel={fill(TEXT.BROADCAST_DEPT_REMOVE_A11Y, { name: dept.name })}
                  onRemove={() => onDepartmentsChange(departments.filter((d) => d.dept_id !== dept.dept_id))}
                />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {audienceType === 'individuals' ? <PeoplePicker people={people} onChange={onPeopleChange} /> : null}
    </View>
  );
}

const makeStyles = (c: AppColors) =>
  StyleSheet.create({
    wrap: { gap: 10 },
    note: { fontSize: 13, lineHeight: 18, color: c.dangerOnSoft },
    hint: { fontSize: 13, lineHeight: 18, color: c.textMuted },
    block: { gap: 10 },
    loading: { alignSelf: 'flex-start', paddingVertical: 8 },
    retry: { minHeight: 44, justifyContent: 'center' },
    retryText: { color: c.primary, fontFamily: AppFonts.psuBold, fontSize: 14 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  });
