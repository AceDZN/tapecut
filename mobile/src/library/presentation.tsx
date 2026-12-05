import React, {createContext, useContext, useEffect, useRef, type RefObject} from 'react';
import {focus, rememberPress, useModalAccessibility} from '../modalAccessibility';
import {
  Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import type {ReactNode} from 'react';
import {colors, Icon, Label} from '../ui';
import type {Project} from '../model';

export const android = Platform.OS === 'android';
const ModalHeading = createContext<RefObject<Text | null> | undefined>(undefined);

export function FullScreenModal({children, focusKey, onBack}: {
  children: ReactNode; focusKey: string; onBack: () => void;
}) {
  const heading = useRef<Text>(null);
  const shown = useRef(false);
  useModalAccessibility();
  useEffect(() => {
    // Wait for the new page to lay out, without stealing focus on progress polls.
    if (!shown.current) return;
    const timer = setTimeout(() => focus(heading), 80);
    return () => clearTimeout(timer);
  }, [focusKey]);
  const contents = (
    <SafeAreaView style={styles.modal}>
      <View aria-modal accessibilityViewIsModal onAccessibilityEscape={onBack} style={styles.modal}>
        <ModalHeading.Provider value={heading}><React.Fragment key={focusKey}>{children}</React.Fragment></ModalHeading.Provider>
      </View>
    </SafeAreaView>
  );
  return (
    <Modal visible animationType="none" presentationStyle="fullScreen" onRequestClose={onBack}
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']}
      onShow={() => {shown.current = true; focus(heading);}}>
      {/* iOS hosts Modal content in a separate UIViewController. Measure there. */}
      {Platform.OS === 'ios' ? <SafeAreaProvider style={styles.modal}>{contents}</SafeAreaProvider> : contents}
    </Modal>
  );
}

export function exactTime(frames: number) {
  const milliseconds = Math.max(0, Math.round(frames / 48));
  const minutes = Math.floor(milliseconds / 60000);
  const seconds = Math.floor(milliseconds / 1000) % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(milliseconds % 1000).padStart(3, '0')}`;
}

export function projectLength(project: Project) {
  return project.clips.reduce((end, clip) => Math.max(end, clip.start + clip.outFrame - clip.inFrame), 0);
}

export function formatBytes(bytes: number) {
  if (bytes < 1000) {
    return `${bytes} B`;
  }
  const divisor = bytes < 1000000 ? 1000 : bytes < 1000000000 ? 1000000 : 1000000000;
  const unit = divisor === 1000 ? 'KB' : divisor === 1000000 ? 'MB' : 'GB';
  return `${Number((bytes / divisor).toFixed(1))} ${unit}`;
}

export function messageFrom(error: unknown, fallback: string) {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

export function Header({title, back, onBack, focusTitle = true}: {
  title: string; back?: string; onBack?: () => void; focusTitle?: boolean;
}) {
  const heading = useContext(ModalHeading);
  return (
    <View>
      {android ? (
        <View style={styles.androidHeader}>
          {onBack && <IconButton icon="arrow-left" label={back ?? 'Back'} onPress={onBack} />}
          <Text ref={focusTitle ? heading : undefined} accessibilityRole="header" style={styles.androidTitle}>{title}</Text>
        </View>
      ) : (
        <>
          {onBack && (
            <Pressable accessibilityRole="button" onPress={onBack} style={styles.backButton}>
              {back !== 'Cancel' && <Icon name="chevron-left" size={20} />}
              <Label style={styles.backLabel}>{back ?? 'Back'}</Label>
            </Pressable>
          )}
          <Heading focusTitle={focusTitle}>{title}</Heading>
        </>
      )}
    </View>
  );
}

export function Heading({children, focusTitle}: {children: ReactNode; focusTitle?: boolean}) {
  const heading = useContext(ModalHeading);
  return <Text ref={focusTitle ? heading : undefined} accessibilityRole="header" style={styles.heading}>{children}</Text>;
}

export function Subheading({children}: {children: ReactNode}) {
  return <Text accessibilityRole="header" style={styles.subheading}>{children}</Text>;
}

export function IconButton({
  icon, label, onPress, disabled,
}: {icon: string; label: string; onPress: () => void; disabled?: boolean}) {
  const target = useRef<View>(null);
  return (
    <Pressable ref={target}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{disabled}}
      disabled={disabled}
      onPress={()=>rememberPress(target,onPress)}
      style={({pressed}) => [styles.iconButton, pressed && styles.pressed, disabled && styles.disabled]}>
      <Icon name={icon} size={23} />
    </Pressable>
  );
}

export function Page({
  children, title, back, onBack, focusTitle,
}: {children: ReactNode; title?: string; back?: string; onBack?: () => void; focusTitle?: boolean}) {
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="handled">
      <View style={styles.pageInner}>
        {title && <Header title={title} back={back} onBack={onBack} focusTitle={focusTitle} />}
        {children}
      </View>
    </ScrollView>
  );
}

export function Card({children}: {children: ReactNode}) {
  return <View style={styles.card}>{children}</View>;
}

export function Row({
  icon, title, detail, value, onPress, trailing, danger, disabled, expanded, selected, arrow,
}: {
  icon?: string; title: string; detail?: string; value?: string; onPress?: () => void;
  trailing?: ReactNode; danger?: boolean; disabled?: boolean; expanded?: boolean;
  selected?: boolean; arrow?: string;
}) {
  const target = useRef<View>(null);
  const contents = (
    <>
      {icon && <View style={styles.rowIcon}><Icon name={icon} size={22} color={danger ? colors.danger : undefined} /></View>}
      <View style={styles.rowText}>
        <Label style={danger ? styles.danger : undefined}>{title}</Label>
        {detail && <Label muted style={styles.detail}>{detail}</Label>}
      </View>
      {value && <Label muted style={styles.rowValue}>{value}</Label>}
      {trailing}
      {onPress && <Icon name={arrow ?? (android ? 'arrow-right' : 'chevron-right')} size={20} />}
    </>
  );
  if (!onPress) {
    return <View style={styles.row}>{contents}</View>;
  }
  return (
    <Pressable ref={target}
      accessibilityRole="button"
      accessibilityState={{expanded, selected, disabled}}
      onPress={() => rememberPress(target, onPress)}
      disabled={disabled}
      style={({pressed}) => [styles.row, pressed && styles.pressed, disabled && styles.disabled]}>
      {contents}
    </Pressable>
  );
}

export function ErrorBox({message}: {message: string | null}) {
  if (!message) {
    return null;
  }
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
      <Icon name="circle-alert" color={colors.danger} size={20} />
      <Label style={styles.errorText}>{message}</Label>
    </View>
  );
}

export const styles = StyleSheet.create({
  modal: {backgroundColor: colors.bg, flex: 1},
  page: {backgroundColor: colors.bg, flex: 1},
  pageContent: {flexGrow: 1, paddingHorizontal: 16, paddingBottom: 24},
  pageInner: {flex: 1, width: '100%', alignSelf: 'center', maxWidth: 640, gap: 16},
  heading: {color: colors.text, fontWeight: '800', fontSize: 34, marginVertical: 4},
  subheading: {color: colors.text, fontWeight: '700', fontSize: 20},
  androidHeader: {minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 4},
  androidTitle: {color: colors.text, fontWeight: '700', fontSize: 26, flex: 1},
  backButton: {minHeight: 48, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center'},
  backLabel: {flexShrink: 1},
  iconButton: {minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 8},
  pressed: {backgroundColor: colors.raised},
  disabled: {opacity: 0.5},
  card: {backgroundColor: colors.panel, borderColor: colors.line, borderWidth: 1, borderRadius: 12, overflow: 'hidden'},
  row: {flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: 12, paddingVertical: 8, gap: 12},
  rowIcon: {minWidth: 26, alignItems: 'center'},
  rowText: {flex: 1, gap: 2},
  rowValue: {flexShrink: 1, textAlign: 'right'},
  detail: {fontSize: 14},
  danger: {color: colors.danger},
  divider: {height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginHorizontal: 12},
  field: {color: colors.text, fontSize: 17, borderColor: colors.line, borderWidth: 1, minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: colors.raised, borderRadius: 10},
  error: {flexDirection: 'row', gap: 8, alignItems: 'center', padding: 12, borderWidth: 1, borderColor: colors.danger, borderRadius: 8},
  errorText: {flex: 1},
});
