/**
 * Ticket 024 - on iOS, presenting a native picker (camera, permission alert,
 * photo library, document picker) while another RN <Modal> is still mounted or
 * dismissing never shows the picker and leaves a transparent Modal over the
 * app, which looks like a frozen app. The medical-certificate source menu is a
 * <Sheet animation="pop">, which keeps its Modal mounted for POP_OUT_MS after
 * close, so every source must wait for the Modal to be gone first.
 *
 * Each case records whether any Modal is still mounted at the instant the
 * native module is called.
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
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { staffId: '0000001' } }) }));
jest.mock('@/hooks/use-holidays', () => ({
  useHolidays: () => ({ ensureRange: jest.fn(), isHoliday: () => false }),
}));
jest.mock('@/hooks/use-action-bar-padding', () => ({ useActionBarBottomPadding: () => 0 }));
jest.mock('@/services/usageTelemetry', () => ({ reportPermission: jest.fn() }));
jest.mock('@/services/absenceService', () => ({
  addabsenceData: jest.fn(),
  getabsenceData: jest.fn(),
  initabsenceData: jest.fn(async () => ({ approverList: [] })),
  removeData: jest.fn(),
  updateabsenceData: jest.fn(),
}));
jest.mock('@/components/keyboard-avoider', () => {
  const { View } = jest.requireActual('react-native');
  return { KeyboardAvoider: View, FORM_KEYBOARD_DISMISS_MODE: 'on-drag' };
});
jest.mock('@/components/screen-header', () => ({ ScreenHeader: () => null }));
jest.mock('@/components/date-picker-field', () => ({ DatePickerField: () => null }));

import React from 'react';
import { Modal } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';

import { Toggle } from '@/components/ui/toggle';
import { TEXT } from '@/constants/text';
import SickScreen from '@/app/absence/sick';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const camera = ImagePicker.launchCameraAsync as jest.Mock;
const library = ImagePicker.launchImageLibraryAsync as jest.Mock;
const cameraPermission = ImagePicker.requestCameraPermissionsAsync as jest.Mock;
const libraryPermission = ImagePicker.requestMediaLibraryPermissionsAsync as jest.Mock;
const document = DocumentPicker.getDocumentAsync as jest.Mock;

let tree: ReactTestRenderer;
/** Modals still on screen at the moment a native module was called. */
let modalsAtCall: Record<string, number>;

function visibleModalCount() {
  return tree.root.findAllByType(Modal).filter((m) => m.props.visible).length;
}

function record(name: string, result: unknown) {
  return jest.fn(async () => {
    modalsAtCall[name] = visibleModalCount();
    return result;
  });
}

function textOf(node: ReactTestInstance | string): string {
  if (typeof node === 'string') return node;
  return node.children.map((child) => textOf(child as ReactTestInstance | string)).join('');
}

async function pressByLabel(label: string) {
  const target = tree.root
    .findAll((n) => typeof n.props.onPress === 'function' && textOf(n).includes(label))
    .pop();
  if (!target) throw new Error(`no pressable labelled ${label}`);
  await act(async () => {
    target.props.onPress();
  });
}

async function openSourceMenu() {
  await act(async () => {
    tree = create(<SickScreen />);
  });
  await act(async () => {
    tree.root.findByType(Toggle).props.onValueChange(true);
  });
  await pressByLabel(TEXT.ABSENCE_MEDICAL_CERTIFICATE_ACTION);
  // The menu is a visible Modal now.
  expect(visibleModalCount()).toBeGreaterThan(0);
}

beforeEach(() => {
  jest.useFakeTimers();
  modalsAtCall = {};
  cameraPermission.mockImplementation(record('cameraPermission', { granted: true }));
  libraryPermission.mockImplementation(record('libraryPermission', { granted: true }));
  camera.mockImplementation(record('camera', { canceled: true, assets: [] }));
  library.mockImplementation(record('library', { canceled: true, assets: [] }));
  document.mockImplementation(record('document', { canceled: true, assets: [] }));
});

afterEach(async () => {
  await act(async () => {
    tree?.unmount();
  });
  jest.useRealTimers();
  jest.clearAllMocks();
});

/** Let time pass in small acts so React commits each timer's state update
 * (one big act would batch them all until the end). */
async function settle() {
  for (let elapsed = 0; elapsed < 1000; elapsed += 20) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(20);
    });
  }
}

describe('sick leave: native pickers wait for the source menu Modal to be gone', () => {
  test('take photo: permission + camera are not requested while the menu Modal is mounted', async () => {
    await openSourceMenu();
    await pressByLabel(TEXT.ABSENCE_MEDICAL_CERTIFICATE_TAKE_PHOTO);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    // Right after the tap nothing native may have been presented yet.
    expect(cameraPermission).not.toHaveBeenCalled();
    expect(camera).not.toHaveBeenCalled();

    await settle();
    expect(camera).toHaveBeenCalledTimes(1);
    expect(modalsAtCall.cameraPermission).toBe(0);
    expect(modalsAtCall.camera).toBe(0);
  });

  test('choose from library: permission + library are not requested while the menu Modal is mounted', async () => {
    await openSourceMenu();
    await pressByLabel(TEXT.ABSENCE_MEDICAL_CERTIFICATE_FROM_LIBRARY);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(libraryPermission).not.toHaveBeenCalled();
    expect(library).not.toHaveBeenCalled();

    await settle();
    expect(library).toHaveBeenCalledTimes(1);
    expect(modalsAtCall.libraryPermission).toBe(0);
    expect(modalsAtCall.library).toBe(0);
  });

  test('choose a file: the document picker is not opened while the menu Modal is mounted', async () => {
    await openSourceMenu();
    await pressByLabel(TEXT.ABSENCE_MEDICAL_CERTIFICATE_FROM_FILE);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(document).not.toHaveBeenCalled();

    await settle();
    expect(document).toHaveBeenCalledTimes(1);
    expect(modalsAtCall.document).toBe(0);
  });
});
