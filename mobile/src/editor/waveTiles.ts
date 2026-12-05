import {useEffect, useMemo, useRef, useState} from 'react';
import {uid, type Source} from '../model';
import {RATE, type Interval} from './frames';

const bucketsPerTile = 128;
const maxBucket = 131_072;
const localTileLimit = 16;
type Invoke = <T>(action: string, payload?: object) => Promise<T>;
type Tile = {
  version: 1;
  sourceId: string;
  tileIndex: number;
  bucketFrames: number;
  startFrame: number;
  endFrame: number;
  peaks: number[];
};
export type WaveDetail = {
  bucketFrames: number;
  tileSpan: number;
  tiles: ReadonlyMap<number, Tile>;
};

function tileLevel(total: number, overviewBins: number, span: number, width: number) {
  if (total < 1 || span < 1 || span > total || (span === total && overviewBins > 0)) return 0;
  // During import, let narrow edits load detail while the background worker
  // owns the broad overview scan.
  if (overviewBins === 0 && span > 20 * RATE) return 0;
  const displayBins = Math.min(384, Math.max(96, width));
  const bucket = Math.max(16, 2 ** Math.ceil(Math.log2(span / displayBins)));
  return bucket <= maxBucket && (overviewBins === 0 || bucket < total / overviewBins) ? bucket : 0;
}

function validTile(
  tile: Tile, sourceId: string, total: number, bucket: number, index: number,
): boolean {
  const start = index * bucket * bucketsPerTile;
  const end = Math.min(total, start + bucket * bucketsPerTile);
  return !!tile && tile.version === 1 && tile.sourceId === sourceId && tile.tileIndex === index &&
    tile.bucketFrames === bucket && tile.startFrame === start && tile.endFrame === end &&
    Array.isArray(tile.peaks) && tile.peaks.length === Math.ceil((end - start) / bucket) &&
    tile.peaks.every(peak => Number.isFinite(peak) && peak >= 0);
}

/** Only request visible tiles at the selected resolution. The source overview
 * continues to use import peaks even while the zoomed detail is pending.
 */
export function useWaveTiles(
  invoke: Invoke, enabled: boolean, source: Source, window: Interval, width: number,
): WaveDetail | undefined {
  const {id, frames, peaks} = source;
  const bucket = enabled ? tileLevel(frames, peaks.length, window.end - window.start, width) : 0;
  const tileSpan = bucket * bucketsPerTile;
  const first = tileSpan ? Math.floor(window.start / tileSpan) : 0;
  const last = tileSpan ? Math.ceil(window.end / tileSpan) - 1 : -1;
  const level = bucket ? `${id}/${source.sha256 ?? ''}/${source.streamIndex ?? ''}/${frames}/${bucket}` : '';
  const saved = useRef(new Map<string, Tile>());
  const [rendered, setRendered] = useState<ReadonlyMap<string, Tile>>(saved.current);

  useEffect(() => {
    if (!level) return;
    let active = true;
    let pending: string | undefined;
    const timer = setTimeout(() => {
      const indices = Array.from({length: last - first + 1}, (_, offset) => first + offset);
      const center = (first + last) / 2;
      indices.sort((left, right) => Math.abs(left - center) - Math.abs(right - center));
      void (async () => {
        for (const tileIndex of indices) {
          if (!active) return;
          const key = `${level}/${tileIndex}`;
          if (saved.current.has(key)) continue;
          const requestId = uid();
          pending = requestId;
          try {
            const tile = await invoke<Tile>('waveformTiles', {
              requestId, sourceId: id, bucketFrames: bucket, tileIndex,
            });
            if (!active) return;
            if (!validTile(tile, id, frames, bucket, tileIndex)) continue;
            const next = new Map(saved.current);
            next.set(key, tile);
            if (next.size > localTileLimit) {
              const oldest = next.keys().next().value;
              if (oldest !== undefined) next.delete(oldest);
            }
            saved.current = next;
            setRendered(next);
          } catch {
            // Leave uncovered ranges visibly incomplete. A later visit retries them.
          } finally {
            pending = undefined;
          }
        }
      })();
    }, 48);
    return () => {
      active = false;
      clearTimeout(timer);
      if (pending) void invoke('cancelWaveformTiles', {requestId: pending}).catch(() => {});
    };
  }, [invoke, level, id, frames, bucket, first, last]);

  return useMemo(() => {
    if (!level) return undefined;
    const tiles = new Map<number, Tile>();
    for (let index = first; index <= last; index++) {
      const tile = rendered.get(`${level}/${index}`);
      if (tile) tiles.set(index, tile);
    }
    return {bucketFrames: bucket, tileSpan, tiles};
  }, [rendered, level, bucket, tileSpan, first, last]);
}

export function detailedWavePath(detail: WaveDetail, visible: Interval, width: number, height: number) {
  const first = Math.floor(visible.start / detail.tileSpan);
  const last = Math.ceil(visible.end / detail.tileSpan) - 1;
  const x = (frame: number) => (frame - visible.start) * width / (visible.end - visible.start);
  let shape = '';
  const pending: {x: number; width: number}[] = [];
  for (let index = first; index <= last; index++) {
    const tile = detail.tiles.get(index);
    if (!tile) {
      const left = x(Math.max(visible.start, index * detail.tileSpan));
      const right = x(Math.min(visible.end, (index + 1) * detail.tileSpan));
      pending.push({x: left, width: right - left});
      continue;
    }
    const top: string[] = [];
    const bottom: string[] = [];
    tile.peaks.forEach((peak, offset) => {
      const position = tile.startFrame + offset * detail.bucketFrames;
      const left = Math.max(visible.start, position);
      const right = Math.min(visible.end, tile.endFrame, position + detail.bucketFrames);
      if (left >= right) return;
      const start = x(left).toFixed(2);
      const end = x(right).toFixed(2);
      const amplitude = Math.max(height * 0.004, Math.min(1, peak) * height * 0.46);
      const high = (height / 2 - amplitude).toFixed(2);
      const low = (height / 2 + amplitude).toFixed(2);
      top.push(`${start} ${high}`, `${end} ${high}`);
      bottom.push(`${start} ${low}`, `${end} ${low}`);
    });
    if (top.length) shape += `M${[...top, ...bottom.reverse()].join('L')}Z`;
  }
  return {shape, pending};
}
