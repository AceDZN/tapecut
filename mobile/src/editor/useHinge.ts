import {useEffect, useState} from 'react';
import {DeviceEventEmitter, Platform} from 'react-native';
import {native} from '../native';

export type Hinge = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  orientation: 'vertical' | 'horizontal';
  separating: boolean;
};

export function useHinge(enabled: boolean) {
  const [hinge, setHinge] = useState<Hinge | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'android' || !enabled) return;
    let active = true;
    let revision = 0;
    const read = async () => {
      const current = ++revision;
      try {
        const result = await native<{hinge: Hinge | null}>('windowLayout');
        if (active && current === revision) setHinge(result.hinge?.separating ? result.hinge : null);
      } catch {
        if (active && current === revision) setHinge(null);
      }
    };
    const subscription = DeviceEventEmitter.addListener('TapeCutWindowLayoutChanged', read);
    void read();
    return () => {
      active = false;
      subscription.remove();
    };
  }, [enabled]);
  return enabled ? hinge : null;
}
