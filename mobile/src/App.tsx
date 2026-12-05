import React, {useCallback, useState} from 'react';
import {ModalVisibility} from './modalAccessibility';
import {ActivityIndicator, Pressable, StatusBar, StyleSheet, View} from 'react-native';
import {SafeAreaProvider, SafeAreaView, initialWindowMetrics} from 'react-native-safe-area-context';
import Editor from './editor/Editor';
import Projects from './library/Projects';
import {GlobalSheets} from './library/GlobalSheets';
import {TapeProvider, useTape} from './session';
import {Button, colors, Icon, Label, Logo} from './ui';

export function Surface() {
  const tape = useTape();
  const [modalCount, setModalCount] = useState(0);
  const registerModal = useCallback(() => {
    setModalCount((n) => n + 1);
    return () => setModalCount((n) => n - 1);
  }, []);
  const covered = !!tape.sheet || modalCount > 0;
  const message = tape.error ?? tape.saveError;
  return (
    <ModalVisibility.Provider value={registerModal}>
      <SafeAreaView style={styles.app}>
        <StatusBar barStyle="light-content" backgroundColor={colors.bg} />
        <View
          style={styles.content}
          aria-hidden={covered}
          accessibilityElementsHidden={covered}
          importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
        >
          {tape.ready ? (
            tape.project ? (
              <Editor key={tape.project.id} />
            ) : (
              <Projects />
            )
          ) : (
            <View style={styles.loading}>
              <Logo />
              {!message && <ActivityIndicator color={colors.amber} />}
            </View>
          )}
          {message && !tape.sheet && (
            <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.banner}>
              <Label style={styles.message}>{message}</Label>
              {!tape.ready || tape.saveError ? (
                <Button
                  label="Retry"
                  onPress={() => {
                    tape.visibleError(null);
                    void tape.retrySave().catch((e) => tape.visibleError(String(e)));
                  }}
                />
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss message"
                  onPress={() => tape.visibleError(null)}
                  style={styles.close}
                >
                  <Icon name="X" />
                </Pressable>
              )}
            </View>
          )}
        </View>
        <GlobalSheets />
      </SafeAreaView>
    </ModalVisibility.Provider>
  );
}
export default function App() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <TapeProvider>
        <Surface />
      </TapeProvider>
    </SafeAreaProvider>
  );
}
const styles = StyleSheet.create({
  content: {flex: 1},
  app: {flex: 1, backgroundColor: colors.bg},
  loading: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20},
  banner: {
    backgroundColor: colors.raised,
    paddingHorizontal: 14,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopColor: colors.amber,
    borderTopWidth: 1,
  },
  message: {flex: 1},
  close: {width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center'},
});
