import React, {useRef} from 'react';
import {
  AccessibilityInfo,
  findNodeHandle,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type {TextProps} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Path, Rect} from 'react-native-svg';
import {rememberPress, useModalAccessibility} from './modalAccessibility';
import * as icons from 'lucide-react-native/icons';

export const colors = {
  bg: '#100E12',
  panel: '#17141A',
  raised: '#211D25',
  line: '#49424D',
  text: '#FFF6E5',
  muted: '#B5AEB9',
  amber: '#FFB84D',
  danger: '#FF5D6C',
  success: '#5FD38D',
  onAmber: '#1A1204',
};
export function Icon({
  name,
  size = 22,
  color = colors.text,
}: {
  name: string;
  size?: number;
  color?: string;
}) {
  const key = name.replace(/(^.|[-_ ]+.)/g, (part) => part.slice(-1).toUpperCase());
  const Glyph = icons[key as keyof typeof icons] ?? icons.Ellipsis;
  return <Glyph size={size} color={color} strokeWidth={1.8} accessible={false} />;
}
export function Label({
  children,
  muted,
  mono,
  style,
  ...props
}: TextProps & {muted?: boolean; mono?: boolean}) {
  return (
    <Text {...props} style={[styles.label, muted && styles.muted, mono && styles.mono, style]}>
      {children}
    </Text>
  );
}
export function Button({
  label,
  onPress,
  disabled = false,
  primary = false,
  selected,
  icon,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  selected?: boolean;
  icon?: string;
}) {
  const target=useRef<View>(null);
  const ink = primary ? colors.onAmber : selected ? colors.amber : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      ref={target}
      aria-pressed={selected}
      accessibilityState={{disabled, selected}}
      disabled={disabled}
      onPress={()=>rememberPress(target,onPress)}
      style={({pressed}) => [
        styles.button,
        primary && styles.primary,
        selected && !primary && styles.selected,
        disabled && styles.disabled,
        pressed && !disabled && styles.pressed,
      ]}
    >
      {icon && <Icon name={icon} size={20} color={ink} />}
      <Label style={[styles.buttonText, {color: ink}]}>{label}</Label>
    </Pressable>
  );
}
export function Logo() {
  return (
    <View accessible accessibilityLabel="TapeCut" style={styles.logo}>
      <Svg width={32} height={32} viewBox="0 0 60 60" accessible={false}>
        {[
          [1, 24, 6, 13],
          [11, 17, 7, 27],
          [22, 23, 6, 15],
          [42, 18, 7, 25],
          [53, 25, 6, 11],
        ].map(([x, y, w, h]) => (
          <Rect key={x} x={x} y={y} width={w} height={h} rx={w / 2} fill={colors.amber} />
        ))}
        <Path
          d="M29 6h14M36 6v48M29 54h14"
          stroke={colors.amber}
          strokeWidth={4.5}
          strokeLinecap="round"
        />
      </Svg>
      <Label style={styles.wordmark}>tapecut</Label>
    </View>
  );
}
export function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  useModalAccessibility();
  const heading = useRef<Text>(null);
  return (
    <Modal
      visible
      transparent
      animationType="none"
      onRequestClose={onClose}
      supportedOrientations={['portrait', 'landscape-left', 'landscape-right']}
      onShow={() => {
        const target = findNodeHandle(heading.current);
        if (target) AccessibilityInfo.setAccessibilityFocus(target);
      }}
    >
      <KeyboardAvoidingView
        style={[styles.scrim, {paddingTop: insets.top + 8}]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessible={false}
          importantForAccessibility="no"
        />
        <View
          aria-modal
          accessibilityViewIsModal
          style={[styles.sheet, {paddingBottom: Math.max(insets.bottom, 12)}]}
        >
          <View style={styles.grip} />
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetContent}>
            <Text accessibilityRole="header" ref={heading} style={styles.title}>
              {title}
            </Text>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
const styles = StyleSheet.create({
  label: {color: colors.text, fontSize: 16},
  muted: {color: colors.muted},
  mono: {
    fontVariant: ['tabular-nums'],
    fontFamily: Platform.select({ios: 'Menlo', android: 'monospace', default: 'monospace'}),
  },
  button: {
    minHeight: 48,
    minWidth: 48,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.raised,
    paddingHorizontal: 12,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 7,
  },
  primary: {backgroundColor: colors.amber, borderColor: colors.amber},
  selected: {borderColor: colors.amber},
  disabled: {opacity: 0.48},
  pressed: {opacity: 0.78},
  buttonText: {fontSize: 16, fontWeight: '600', textAlign: 'center', flexShrink: 1},
  logo: {alignItems: 'center', flexDirection: 'row', gap: 7},
  wordmark: {fontSize: 24, fontWeight: '800', letterSpacing: -0.8},
  scrim: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.63)',
  },
  sheet: {
    width: '100%',
    maxWidth: 660,
    maxHeight: '100%',
    borderTopWidth: 1,
    borderColor: colors.line,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    backgroundColor: colors.panel,
    flexShrink: 1,
  },
  grip: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    backgroundColor: '#756D7A',
    marginTop: 10,
    marginBottom: 4,
  },
  sheetContent: {padding: 18, gap: 14},
  title: {fontSize: 25, fontWeight: '700', letterSpacing: -0.6, color: colors.text},
});
