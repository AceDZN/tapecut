import {createContext, useContext, useLayoutEffect, type RefObject} from 'react';
import {AccessibilityInfo, findNodeHandle, type Text, type View} from 'react-native';

export const ModalVisibility = createContext<() => () => void>(() => () => {});
type Target = RefObject<View | Text | null>;
let lastTarget: Target | undefined;
let generation = 0;

export function rememberPress(target: Target, action: () => void) {
  lastTarget = target;
  action();
}

export function focus(target?: Target) {
  const node = target?.current;
  if (!node) return;
  const tag = findNodeHandle(node);
  if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
}

export function useModalAccessibility() {
  const register = useContext(ModalVisibility);
  useLayoutEffect(() => {
    const origin = lastTarget;
    const activeGeneration = ++generation;
    const release = register();
    return () => {
      release();
      setTimeout(() => {
        if (activeGeneration === generation) focus(origin);
      }, 100);
    };
  }, [register]);
}
