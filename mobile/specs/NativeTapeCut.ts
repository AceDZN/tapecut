import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

export interface Spec extends TurboModule {
  execute(action: string, payloadJSON: string): Promise<string>;
}

export default TurboModuleRegistry.get<Spec>('TapeCutNative');
