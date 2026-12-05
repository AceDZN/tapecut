import React from 'react';
import * as RN from 'react-native-web';
export * from 'react-native-web';

export const Platform = {...RN.Platform, OS: 'ios', Version: 'host', select: <T,>(variants: {ios?: T; native?: T; default?: T}) =>
  variants.ios ?? variants.native ?? variants.default};

const fontScale = new URLSearchParams(location.search).get('text') === '200' ? 2 : 1;
export function useWindowDimensions() {
  return {...RN.useWindowDimensions(), fontScale};
}

function scaledStyle(style: unknown) {
  return RN.StyleSheet.flatten(style);
}

export const Text = React.forwardRef(({style, allowFontScaling = true, maxFontSizeMultiplier, ...props}: any, ref: any) => {
  const flat = scaledStyle(style);
  const factor = allowFontScaling ? Math.min(fontScale, maxFontSizeMultiplier || fontScale) : 1;
  const scaled = factor === 1 ? null : {
    fontSize: (flat?.fontSize ?? 14) * factor,
    ...(flat?.lineHeight && {lineHeight: flat.lineHeight * factor}),
  };
  return <RN.Text {...props} ref={ref} style={[style, scaled]} />;
});

export const TextInput = React.forwardRef(({style, allowFontScaling = true, ...props}: any, ref: any) => {
  const scaled = fontScale !== 1 && allowFontScaling ? {fontSize: (scaledStyle(style)?.fontSize ?? 14) * fontScale} : null;
  return <RN.TextInput {...props} ref={ref} style={[style, scaled]} />;
});

export const TurboModuleRegistry = {get: () => null};

export function findNodeHandle(ref: HTMLElement | null) {
  return ref;
}

export const AccessibilityInfo = {
  ...RN.AccessibilityInfo,
  setAccessibilityFocus(element: HTMLElement | null) {
    if (!element) return;
    if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '-1');
    element.focus({preventScroll: true});
  },
  announceForAccessibility(message: string) {
    const live = document.createElement('span');
    live.setAttribute('role', 'status');
    live.setAttribute('data-host-announcement', '');
    Object.assign(live.style, {position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clipPath: 'inset(50%)'});
    document.body.append(live);
    requestAnimationFrame(() => { live.textContent = message; });
    setTimeout(() => live.remove(), 1000);
  },
};
