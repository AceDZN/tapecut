import React, {useEffect, useRef, useState} from 'react';
import {
  KeyboardAvoidingView, Modal, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type StyleProp, type TextStyle, type ViewStyle,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Icon} from '../ui';
import {frameTime, parseTime} from './frames';

import {focus, rememberPress, useModalAccessibility} from '../modalAccessibility';

export const palette = {
  background: '#100E12',
  surface: '#17141A',
  raised: '#211D25',
  field: '#1C1820',
  border: '#423A48',
  seam: '#302A34',
  text: '#FFF6E5',
  muted: '#B5AEB9',
  accent: '#FFB84D',
  amberInk: '#1A1204',
  danger: '#FF5D6C',
  success: '#5FD38D',
};

export const trackColors = [
  ['Violet', '#8B70FF'], ['Teal', '#1FCEBA'], ['Pink', '#F784B2'],
  ['Blue', '#4DAEFF'], ['Green', '#6BD879'], ['Coral', '#FF836D'],
] as const;

export function Caption({children, style}: {children: React.ReactNode; style?: StyleProp<TextStyle>}) {
  return <Text style={[styles.caption, style]}>{children}</Text>;
}

type ActionProps = {
  label: string;
  onPress: () => void;
  icon?: string;
  iconSize?: number;
  iconOnly?: boolean;
  variant?: 'plain' | 'primary' | 'danger' | 'card';
  disabled?: boolean;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
  vertical?: boolean;
  smallLabel?: boolean;
  hint?: string;
  accessibilityLabel?: string;
  testID?: string;
  targetRef?: React.RefObject<View | null>;
};

export function Action({
  label, onPress, icon, iconSize, iconOnly, variant = 'card', disabled, selected,
  style, vertical, smallLabel, hint, accessibilityLabel, testID, targetRef,
}: ActionProps) {
  const ownTarget = useRef<View>(null);
  const target = targetRef ?? ownTarget;
  const color = variant === 'primary' ? palette.amberInk
    : variant === 'danger' ? palette.danger : selected ? palette.accent : palette.text;
  return (
    <Pressable
      testID={testID} ref={target}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={hint}
      accessibilityState={{disabled, selected}} aria-pressed={selected}
      disabled={disabled}
      onPress={() => rememberPress(target, onPress)}
      style={({pressed}) => [
        styles.action, variant === 'plain' && styles.plain, variant === 'primary' && styles.primary,
        variant === 'danger' && styles.danger, selected && styles.selected, vertical && styles.vertical,
        iconOnly && styles.iconOnly, disabled && styles.disabled, pressed && styles.pressed, style,
      ]}>
      {icon && <Icon name={icon} size={iconSize ?? (vertical ? 21 : 18)} color={color} />}
      {!iconOnly && <Text style={[styles.actionText, smallLabel && styles.smallLabel, {color}]}>{label}</Text>}
    </Pressable>
  );
}

export function Row({label, detail, icon, onPress, color}: {
  label: string; detail?: string; icon?: string; onPress: () => void; color?: string;
}) {
  const target = useRef<View>(null);
  return (
    <Pressable ref={target} accessibilityRole="button" accessibilityLabel={detail ? `${label}, ${detail}` : label}
      onPress={() => rememberPress(target, onPress)}
      style={({pressed}) => [styles.listRow, pressed && styles.pressed]}>
      {icon && <Icon name={icon} size={19} color={color ?? palette.text} />}
      <Text style={[styles.rowLabel, color ? {color} : undefined]}>{label}</Text>
      {detail && <Text style={styles.rowDetail}>{detail}</Text>}
      <Icon name="ChevronRight" size={18} color={palette.muted} />
    </Pressable>
  );
}

export function Dot({color}: {color: string}) {
  return <View importantForAccessibility="no" style={[styles.dot, {backgroundColor: color}]} />;
}

export function Panel({children, style}: {children: React.ReactNode; style?: StyleProp<ViewStyle>}) {
  return <View style={[styles.panel, style]}>{children}</View>;
}

export function Field({label, value, onPress, style, accessibilityLabel}: {
  label?: string; value: string; onPress?: () => void; style?: StyleProp<ViewStyle>; accessibilityLabel?: string;
}) {
  const target = useRef<View>(null);
  const contents = <Text style={styles.fieldText}>{value}</Text>;
  return (
    <View style={[styles.fieldGroup, style]}>
      {label && <Caption>{label}</Caption>}
      {onPress
        ? <Pressable ref={target} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? (label ? `${label}, ${value}` : value)}
            onPress={() => rememberPress(target, onPress)}
            style={styles.field}>{contents}</Pressable>
        : <View style={[styles.field, styles.readonlyField]}>{contents}</View>}
    </View>
  );
}

export function StepPicker({value, onChange}: {value: number; onChange: (value: number) => void}) {
  return (
    <View style={styles.stepPicker}>
      {[1, 10, 100].map(step => (
        <Action key={step} label={`${step} ms`} style={styles.flex} selected={value === step * 48}
          variant={value === step * 48 ? 'primary' : 'plain'} smallLabel onPress={() => onChange(step * 48)} />
      ))}
    </View>
  );
}

export function TimeStepper({label, frames, step, min, max, onChange, onInput, showLabel = true, valueFirst = false}: {
  label: string; frames: number; step: number; min: number; max: number;
  onChange: (value: number) => void; onInput: () => void; showLabel?: boolean; valueFirst?: boolean;
}) {
  const field = <Field value={frameTime(frames)} accessibilityLabel={`${label}, ${frameTime(frames)}`} onPress={onInput} style={styles.flex} />;
  return (
    <View style={styles.fieldGroup}>
      {showLabel && <Caption>{label}</Caption>}
      <View style={styles.inline}>
        {valueFirst && field}
        <Action label={`Decrease ${label.toLowerCase()}`} icon="Minus" iconSize={26} iconOnly disabled={frames <= min}
          onPress={() => onChange(Math.max(min, frames - step))} />
        {!valueFirst && field}
        <Action label={`Increase ${label.toLowerCase()}`} icon="Plus" iconSize={26} iconOnly disabled={frames >= max}
          onPress={() => onChange(Math.min(max, frames + step))} />
      </View>
    </View>
  );
}

export function EditInput({
  label, initial, initialFrames, onSave, time, min, max, frameMode, saveLabel = 'Done',
}: {
  label: string; initial: string; onSave: (value: string | number) => void;
  time?: boolean; min?: number; max?: number; frameMode?: boolean; saveLabel?: string; initialFrames?: number;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState('');
  function submit() {
    if (!time && !frameMode) {
      const name = draft.trim();
      if (name) onSave(name);
      else setError('Enter a name.');
      return;
    }
    const frameDraft = draft.trim();
    const frames = frameMode
      ? (/^\d+$/.test(frameDraft) ? Number(frameDraft) : null)
      : draft === initial && initialFrames !== undefined ? initialFrames : parseTime(draft);
    if (frames == null || !Number.isSafeInteger(frames) || frames < (min ?? 0) || frames > (max ?? Infinity)) {
      const unit = frameMode ? ' frames' : '';
      const lower = frameMode ? (min ?? 0) : frameTime(min ?? 0);
      const upper = frameMode ? (max ?? 0) : frameTime(max ?? 0);
      setError(`Enter a value from ${lower} to ${upper}${unit}.`);
      return;
    }
    onSave(frames);
  }
  return (
    <>
      <Caption>{label}</Caption>
      <TextInput
        accessibilityLabel={label}
        value={draft}
        onChangeText={text => {setDraft(text); setError('');}}
        onSubmitEditing={submit}
        returnKeyType="done"
        style={styles.input}
        placeholderTextColor={palette.muted}
        autoCapitalize={time || frameMode ? 'none' : 'sentences'}
        autoCorrect={!time && !frameMode}
        maxLength={time || frameMode ? 16 : 120}
        keyboardType={frameMode ? 'number-pad' : 'default'}
        selectTextOnFocus
      />
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
      <Action label={saveLabel} variant="primary" onPress={submit} />
    </>
  );
}

export function Overlay({title, onClose, children, full = false, footer}: {
  title: string; onClose: () => void; children: React.ReactNode; full?: boolean; footer?: React.ReactNode;
}) {
  const heading = useRef<Text>(null);
  const insets = useSafeAreaInsets();
  useModalAccessibility();
  useEffect(() => {
    const timer = setTimeout(() => focus(heading), 100);
    return () => clearTimeout(timer);
  }, [title]);
  return (
    <Modal transparent={!full} animationType="none" visible onRequestClose={onClose}
      statusBarTranslucent={false} navigationBarTranslucent={false}
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']}
      onShow={() => focus(heading)}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.overlay, full && styles.overlayFull, {paddingTop: insets.top}]}>
        {!full && <Pressable accessibilityElementsHidden importantForAccessibility="no"
          style={StyleSheet.absoluteFill} onPress={onClose} />}
        <View aria-modal accessibilityViewIsModal style={[styles.sheet, full && styles.sheetFull, {paddingBottom: Math.max(12, insets.bottom)}]}>
          {!full && <View importantForAccessibility="no" style={styles.grabber} />}
          <View style={styles.sheetHeader}>
            <Text accessibilityRole="header" ref={heading} style={styles.sheetTitle}>{title}</Text>
            <Action label={full ? 'Back' : 'Dismiss'} icon={full ? 'ChevronLeft' : 'X'}
              variant="plain" iconOnly onPress={onClose} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetContent}>
            {children}
          </ScrollView>
          {footer && <View style={styles.sheetFooter}>{footer}</View>}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export const styles = StyleSheet.create({
  action: {
    minHeight: 48, minWidth: 48, borderWidth: 1, borderColor: palette.border, borderRadius: 9,
    backgroundColor: palette.raised, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 7, paddingHorizontal: 10, paddingVertical: 7,
  },
  plain: {backgroundColor: 'transparent', borderColor: 'transparent'},
  primary: {backgroundColor: palette.accent, borderColor: palette.accent},
  danger: {backgroundColor: '#331D22', borderColor: '#60404A'},
  selected: {borderColor: palette.accent},
  disabled: {opacity: 0.45},
  pressed: {opacity: 0.74},
  actionText: {fontSize: 16, fontWeight: '600', flexShrink: 1, textAlign: 'center'},
  smallLabel: {fontSize: 13},
  vertical: {flexDirection: 'column', gap: 4, paddingHorizontal: 4},
  iconOnly: {paddingHorizontal: 0, width: 48},
  caption: {fontSize: 14, color: palette.muted},
  inline: {flexDirection: 'row', alignItems: 'center', gap: 8},
  flex: {flex: 1, minWidth: 0},
  listRow: {
    flexDirection: 'row', alignItems: 'center', minHeight: 52, gap: 10,
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1,
    borderColor: palette.border, backgroundColor: palette.raised,
  },
  rowLabel: {color: palette.text, fontSize: 16, flex: 1, fontWeight: '500'},
  rowDetail: {color: palette.muted, fontSize: 14, fontVariant: ['tabular-nums'], flexShrink: 1},
  dot: {width: 11, height: 11, borderRadius: 3},
  panel: {borderWidth: 1, borderColor: palette.seam, borderRadius: 9, backgroundColor: palette.surface},
  fieldGroup: {gap: 5},
  field: {
    minHeight: 48, paddingHorizontal: 5, paddingVertical: 6, justifyContent: 'center',
    alignItems: 'center', borderRadius: 7, borderWidth: 1, borderColor: palette.border,
    backgroundColor: palette.field,
  },
  readonlyField: {borderColor: palette.seam},
  fieldText: {
    fontVariant: ['tabular-nums'], color: palette.text, fontWeight: '700', fontSize: 16,
    textAlign: 'center', letterSpacing: 0.25,
  },
  stepPicker: {flexDirection: 'row', gap: 2, padding: 2, borderWidth: 1, borderColor: palette.border,
    borderRadius: 9, backgroundColor: palette.field},
  input: {
    minHeight: 48, fontSize: 16, color: palette.text, backgroundColor: palette.field,
    borderWidth: 1, borderColor: palette.border, borderRadius: 8, paddingHorizontal: 12,
  },
  error: {color: palette.danger, fontSize: 15},
  overlay: {flex: 1, justifyContent: 'flex-end', backgroundColor: '#0000009C'},
  overlayFull: {backgroundColor: palette.background},
  sheet: {
    minHeight: 180, maxHeight: '90%', backgroundColor: palette.surface,
    borderColor: palette.border, borderWidth: 1, borderTopLeftRadius: 20,
    borderTopRightRadius: 20, paddingTop: 4, paddingHorizontal: 14,
    width: '100%', maxWidth: 680, alignSelf: 'center',
  },
  sheetFull: {
    flex: 1, maxHeight: '100%', paddingTop: 6,
    borderRadius: 0, borderWidth: 0, backgroundColor: palette.background,
  },
  grabber: {height: 4, width: 36, alignSelf: 'center', backgroundColor: '#736A7A', marginVertical: 6, borderRadius: 2},
  sheetHeader: {flexDirection: 'row', alignItems: 'center', gap: 6, paddingBottom: 5},
  sheetTitle: {color: palette.text, flex: 1, fontSize: 25, fontWeight: '700'},
  sheetContent: {gap: 10, paddingBottom: 10},
  sheetFooter: {paddingTop: 8},
});
