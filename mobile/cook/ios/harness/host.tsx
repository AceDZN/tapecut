import React from 'react';
import {createRoot} from 'react-dom/client';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {Surface} from '../../../src/App';
import {TapeProvider} from '../../../src/session';
import {hostNative} from './native-host';

const initialMetrics = {
  frame: {x: 0, y: 0, width: innerWidth, height: innerHeight},
  insets: {top: 0, left: 0, bottom: 0, right: 0},
};

createRoot(document.getElementById('root')!).render(
  <SafeAreaProvider initialMetrics={initialMetrics}>
    <TapeProvider native={hostNative}><Surface /></TapeProvider>
  </SafeAreaProvider>,
);
