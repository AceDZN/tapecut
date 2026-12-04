interface Window {
  /** Set while a source (or part of one) is being dragged from the shell; read by the timeline during dragover. */
  __tapecutDrag?: { sourceId: string; range: { start: number; end: number } | null }
}
