import { useEffect, useLayoutEffect, useRef } from 'react'
import { shallow } from 'zustand/shallow'
import { ShieldCheck } from 'lucide-react'
import { formatDb } from '../../lib/time'
import { LevelMeter } from './LevelMeter'
import { useFrame } from './frame'
import { getProjectDuration, useEditor } from '../../store'
import { engine } from '../../audio'
import './timeline.css'
import { MasterSection, Toolbar } from './Toolbar'
import { Ruler } from './Ruler'
import { TrackHeaders } from './TrackHeaders'
import { Lanes } from './Lanes'
import { useTimelineShortcuts } from './useTimelineShortcuts'
import { onFrame } from './frame'
import { applyContentWidth, setScrollLeft, updateWindow, useView, view, zoomAt } from './view'

export function Timeline() {
  useTimelineShortcuts()
  return (
    <div className="tl-root">
      <Toolbar />
      <TimelineViewport />
      <WorkspaceStatus />
    </div>
  )
}

function TimelineViewport() {
  const rootRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)

  // Register handles + read layout tokens before first paint.
  useLayoutEffect(() => {
    const root = rootRef.current!
    const scroll = scrollRef.current!
    view.scrollEl = scroll
    view.contentEl = contentRef.current
    const cs = getComputedStyle(root)
    const num = (name: string, fallback: number) => parseFloat(cs.getPropertyValue(name)) || fallback
    useView.setState({
      trackH: num('--track-h', 96),
      headerW: num('--track-header-w', 208),
      rulerH: num('--ruler-h', 30),
      viewportW: Math.max(100, scroll.clientWidth - num('--track-header-w', 208)),
    })
    view.expectedScrollLeft = scroll.scrollLeft
    applyContentWidth()
    updateWindow(true)
    return () => {
      view.scrollEl = null
      view.contentEl = null
    }
  }, [])

  // Viewport size.
  useEffect(() => {
    const scroll = scrollRef.current!
    const ro = new ResizeObserver(() => {
      const css = getComputedStyle(rootRef.current!)
      const headerW = parseFloat(css.getPropertyValue('--track-header-w')) || 208
      const trackH = parseFloat(css.getPropertyValue('--track-h')) || 96
      const rulerH = parseFloat(css.getPropertyValue('--ruler-h')) || 30
      useView.setState({ headerW, trackH, rulerH, viewportW: Math.max(100, scroll.clientWidth - headerW) })
      applyContentWidth()
      updateWindow(true)
    })
    ro.observe(scroll)
    return () => ro.disconnect()
  }, [])

  // Content width follows the document (CSS variable, no React render).
  useEffect(() => {
    const unsubEditor = useEditor.subscribe(
      (s) => [s.pxPerSec, getProjectDuration(s), s.loop?.end ?? 0] as const,
      () => applyContentWidth(),
      { equalityFn: shallow },
    )
    const unsubPlay = useEditor.subscribe(
      (s) => s.isPlaying,
      (playing) => {
        if (playing) view.followSuspended = false
      },
    )
    return () => {
      unsubEditor()
      unsubPlay()
    }
  }, [])

  // Device pixel ratio (moving between displays) and web-font load -> canvas redraw.
  useEffect(() => {
    let mq: MediaQueryList | null = null
    const watch = () => {
      mq?.removeEventListener('change', onChange)
      mq = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      mq.addEventListener('change', onChange)
    }
    const onChange = () => {
      useView.setState({ dpr: window.devicePixelRatio || 1 })
      watch()
    }
    watch()
    let alive = true
    document.fonts?.ready.then(() => {
      if (alive) useView.setState((s) => ({ fontRev: s.fontRev + 1 }))
    })
    return () => {
      alive = false
      mq?.removeEventListener('change', onChange)
    }
  }, [])

  // Scroll: tile window + detect user scrolling during playback.
  useEffect(() => {
    const scroll = scrollRef.current!
    const onScroll = () => {
      if (Math.abs(scroll.scrollLeft - view.expectedScrollLeft) > 1 && useEditor.getState().isPlaying && !view.gesturing) {
        view.followSuspended = true
      }
      view.expectedScrollLeft = scroll.scrollLeft
      updateWindow()
    }
    scroll.addEventListener('scroll', onScroll, { passive: true })
    return () => scroll.removeEventListener('scroll', onScroll)
  }, [])

  // Wheel: Ctrl/Cmd (and trackpad pinch) zooms at the cursor; Shift scrolls horizontally.
  useEffect(() => {
    const scroll = scrollRef.current!
    const onWheel = (e: WheelEvent) => {
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? scroll.clientHeight : 1
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const dy = Math.max(-300, Math.min(300, e.deltaY * unit))
        const k = Math.abs(dy) < 40 ? 0.012 : 0.0025 // pinch sends small deltas, wheels big ones
        const pps = useEditor.getState().pxPerSec
        const { headerW, viewportW } = useView.getState()
        const viewX = Math.max(0, Math.min(viewportW, e.clientX - scroll.getBoundingClientRect().left - headerW))
        const anchor = (scroll.scrollLeft + viewX) / pps
        zoomAt(pps * Math.exp(-dy * k), anchor, viewX)
      } else if (e.shiftKey && Math.abs(e.deltaX) < Math.abs(e.deltaY)) {
        e.preventDefault()
        scroll.scrollLeft += e.deltaY * unit
      }
    }
    scroll.addEventListener('wheel', onWheel, { passive: false })
    return () => scroll.removeEventListener('wheel', onWheel)
  }, [])

  // Playhead: positioned per frame from the engine; follows during playback.
  useEffect(() => {
    let lastX = NaN
    return onFrame(() => {
      const st = useEditor.getState()
      const pps = st.pxPerSec
      const t = engine.getTime()
      const { dpr, viewportW } = useView.getState()
      const x = Math.round(t * pps * dpr) / dpr
      if (x !== lastX) {
        lastX = x
        const tf = `translateX(${x}px)`
        if (view.playheadEl) view.playheadEl.style.transform = tf
        if (view.playheadHeadEl) view.playheadHeadEl.style.transform = tf
      }
      const scroll = view.scrollEl
      if (!st.isPlaying || view.gesturing || !scroll) return
      const sl = scroll.scrollLeft
      if (view.followSuspended) {
        // Resume once the playhead is back in view on its own.
        if (x >= sl && x <= sl + viewportW - 48) view.followSuspended = false
        return
      }
      if (x > sl + viewportW - 24 || x < sl) setScrollLeft(x - 32)
    })
  }, [])

  return (
    <div className="tl-viewport" ref={rootRef}>
      <div className="tl-scroll" ref={scrollRef}>
        <div className="tl-content" ref={contentRef}>
          <div className="tl-ruler-row">
            <div className="tl-corner">
              <span className="label">Tracks</span>
            </div>
            <Ruler />
          </div>
          <div className="tl-body">
            <TrackHeaders />
            <Lanes />
          </div>
        </div>
      </div>
      <EmptyHint />
    </div>
  )
}

function EmptyHint() {
  const empty = useEditor((s) => Object.keys(s.clips).length === 0)
  const nTracks = useEditor((s) => s.tracks.length)
  const trackH = useView((s) => s.trackH)
  if (!empty) return null
  return (
    <div className="tl-empty" style={{ height: Math.max(1, nTracks) * trackH }} aria-hidden>
      <div className="tl-empty__text">
        Drag a sample here, or press <span className="kbd">A</span> to add the sampler selection
      </div>
    </div>
  )
}


const readMasterLevels = () => engine.getMasterLevels()

function WorkspaceStatus() {
  const left = useRef<HTMLSpanElement>(null)
  const right = useRef<HTMLSpanElement>(null)
  const playing = useEditor((s) => s.isPlaying)
  useFrame(() => {
    const levels = engine.getMasterLevels()
    if (left.current) left.current.textContent = formatDb(levels.left)
    if (right.current) right.current.textContent = formatDb(levels.right)
  })
  return (
    <footer className="tl-status">
      <span className="tl-status__privacy"><ShieldCheck aria-hidden="true" />Files stay on your device</span>
      <span className="tl-status__transport" role="status">{playing ? 'Playing' : 'Ready when you are'}</span>
      <MasterSection />
      <div className="tl-status__output" aria-label="Stereo output level">
        <span className="tl-status__channels" aria-hidden="true"><span>L</span><span>R</span></span>
        <LevelMeter read={readMasterLevels} orientation="horizontal" className="tl-status__meter" />
        <span className="tl-status__db mono" aria-hidden="true"><span ref={left}>−∞ dB</span><span ref={right}>−∞ dB</span></span>
      </div>
    </footer>
  )
}
