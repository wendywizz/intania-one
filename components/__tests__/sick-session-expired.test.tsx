/**
 * Ticket 025 review (MED-1, LOW) - when the sign-in can no longer be renewed
 * (SessionExpiredError from the submit), the sick-leave form must not sign the
 * person out by itself: that throws away what they typed. It asks first; only
 * "sign in" signs out (once, however many taps), and "cancel" keeps the form.
 */
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(),
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));
jest.mock('@/components/ui/icon-symbol', () => ({ IconSymbol: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: 'SafeAreaView',
}));
// The jest NativeAnimated stub never fires an animation's finish callback, so
// the real pop hook would never unmount its Modal. Model its documented
// contract with timers instead: the Modal stays mounted for POP_OUT_MS after
// `visible` goes false. afterSheetClosed() / POP_OUT_MS stay the real ones.
jest.mock('@/hooks/use-pop-animation', () => {
  const actual = jest.requireActual('@/hooks/use-pop-animation');
  const { useEffect, useState } = jest.requireActual('react');
  return {
    ...actual,
    usePopAnimation: (visible: boolean) => {
      const [isMounted, setIsMounted] = useState(visible);
      useEffect(() => {
        if (visible) {
          setIsMounted(true);
          return undefined;
        }
        const id = setTimeout(() => setIsMounted(false), actual.POP_OUT_MS);
        return () => clearTimeout(id);
      }, [visible]);
      return { isMounted, backdropStyle: { opacity: 1 }, panelStyle: { transform: [] } };
    },
  };
});
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
    useLocalSearchParams: () => ({}),
    useFocusEffect: (callback: () => void) => useEffect(callback, [callback]),
  };
});
const mockSignOut = jest.fn();
jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { staffId: '0000001' }, signOut: mockSignOut }),
}));
jest.mock('@/hooks/use-holidays', () => ({
  useHolidays: () => ({ ensureRange: jest.fn(), ensureMonth: jest.fn(), holidaySet: new Set(), isHoliday: () => false }),
}));
jest.mock('@/utils/navigation', () => ({ navReplace: jest.fn() }));
jest.mock('@/hooks/use-action-bar-padding', () => ({ useActionBarBottomPadding: () => 0 }));
jest.mock('@/services/usageTelemetry', () => ({ reportPermission: jest.fn() }));
jest.mock('@/services/absenceService', () => ({
  addabsenceData: jest.fn(),
  getabsenceData: jest.fn(),
  initabsenceData: jest.fn(async () => ({ approverList: [{ value: 'A1', label: 'Approver', staffId: '0000002' }] })),
  removeData: jest.fn(),
  updateabsenceData: jest.fn(),
}));
jest.mock('@/components/keyboard-avoider', () => {
  const { View } = jest.requireActual('react-native');
  return { KeyboardAvoider: View, FORM_KEYBOARD_DISMISS_MODE: 'on-drag' };
});
jest.mock('@/components/screen-header', () => ({ ScreenHeader: () => null }));
jest.mock('@/components/date-picker-field', () => ({
  DatePickerField: (props: Record<string, unknown>) => require('react').createElement('DatePickerField', props),
}));

import React from 'react';
import { TextInput } from 'react-native';
import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';

import { SelectSheet } from '@/components/ui/select-sheet';
import { TEXT } from '@/constants/text';
import SickScreen from '@/app/absence/sick';
import { addabsenceData } from '@/services/absenceService';
import { SessionExpiredError } from '@/services/sessionExpiredError';
import { navReplace } from '@/utils/navigation';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let tree: ReactTestRenderer;

function textOf(node: ReactTestInstance | string): string {
  if (typeof node === 'string') return node;
  return node.children.map((child) => textOf(child as ReactTestInstance | string)).join('');
}

function findByLabel(label: string) {
  return tree.root
    .findAll((n) => typeof n.props.onPress === 'function' && textOf(n).includes(label))
    .pop();
}

async function pressByLabel(label: string) {
  const target = findByLabel(label);
  if (!target) throw new Error(`no pressable labelled ${label}`);
  await act(async () => {
    target.props.onPress();
  });
}

async function fillAndSubmit() {
  await act(async () => {
    tree = create(<SickScreen />);
  });
  const day = new Date(2026, 11, 16);
  await act(async () => {
    tree.root.findAllByType(SelectSheet as never)[0].props.onSelect({ id: 'A1' });
  });
  const inputs = tree.root.findAllByType(TextInput);
  await act(async () => {
    inputs[0].props.onChangeText('fever');
  });
  await act(async () => {
    inputs[1].props.onChangeText('0812345678');
  });
  const pickers = tree.root.findAll((n) => (n.type as unknown) === 'DatePickerField');
  await act(async () => {
    pickers[0].props.onChange(day);
  });
  await act(async () => {
    tree.root.findAll((n) => (n.type as unknown) === 'DatePickerField')[1].props.onChange(day);
  });
  await pressByLabel(TEXT.ABSENCE_SUBMIT_REQUEST);
  await pressByLabel(TEXT.ABSENCE_CONFIRM_SUBMIT_ACTION);
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 18, 9, 0));
  (addabsenceData as jest.Mock).mockRejectedValue(new SessionExpiredError());
  mockSignOut.mockResolvedValue(undefined);
});

afterEach(async () => {
  await act(async () => {
    tree?.unmount();
  });
  jest.useRealTimers();
  jest.clearAllMocks();
});

async function pass(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

describe('sick leave: session expired on submit', () => {
  test('asks before signing out, and does not sign out on its own', async () => {
    await fillAndSubmit();
    expect(addabsenceData).toHaveBeenCalledTimes(1);
    await pass(10_000);

    expect(mockSignOut).not.toHaveBeenCalled();
    expect(navReplace).not.toHaveBeenCalled();
    expect(findByLabel(TEXT.AUTH_LOGIN)).toBeTruthy();
  });

  test('cancel keeps the form and does not sign out', async () => {
    await fillAndSubmit();
    await pressByLabel(TEXT.CANCEL);
    await pass(10_000);

    expect(mockSignOut).not.toHaveBeenCalled();
    expect(navReplace).not.toHaveBeenCalled();
    expect(tree.root.findAllByType(TextInput)[0].props.value).toBe('fever');
  });

  test('sign in signs out once even when tapped repeatedly, then goes to login', async () => {
    await fillAndSubmit();
    const confirm = findByLabel(TEXT.AUTH_LOGIN)!;
    await act(async () => {
      confirm.props.onPress();
      confirm.props.onPress();
    });
    await pass(1000);

    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(navReplace).toHaveBeenCalledWith('/');
  });

  test('a failing sign-out is handled (no unhandled rejection) and the dialog can be retried', async () => {
    mockSignOut.mockRejectedValueOnce(new Error('storage'));
    await fillAndSubmit();
    await pressByLabel(TEXT.AUTH_LOGIN);
    await pass(1000);

    expect(mockSignOut).toHaveBeenCalledTimes(1);
    await pressByLabel(TEXT.AUTH_LOGIN);
    await pass(1000);
    expect(mockSignOut).toHaveBeenCalledTimes(2);
  });
});
