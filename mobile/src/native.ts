import TapeCutNative from '../specs/NativeTapeCut';
export async function native<T>(action: string, payload: object = {}): Promise<T> {
  if (!TapeCutNative) throw new Error('This build is missing the TapeCut native module.');
  return JSON.parse(await TapeCutNative.execute(action, JSON.stringify(payload))) as T;
}
