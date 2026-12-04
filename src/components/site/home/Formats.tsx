const INPUT_AUDIO = ['MP3', 'WAV', 'M4A', 'AAC', 'OGG', 'FLAC']
const INPUT_VIDEO = ['MP4', 'MOV', 'WebM']
const OUTPUT = ['WAV', 'MP3']

export function Formats() {
  return (
    <section className="st-section st-section--tight-top" aria-labelledby="formats-title">
      <div className="st-container">
        <div className="st-formats">
          <div className="st-formats__intro">
            <p className="st-eyebrow">Formats</p>
            <h2 id="formats-title" className="st-h2">Bring the files you have</h2>
            <p className="st-section__lead">
              Common audio and video formats open directly. For video, the audio track is used. What a
              browser can decode varies a little, so a file that won’t open in one browser may open in
              another.
            </p>
          </div>
          <div className="st-formats__groups">
            <div className="st-formats__group">
              <h3 className="st-formats__title">Opens</h3>
              <ul className="st-chips" aria-label="Audio formats">
                {INPUT_AUDIO.map((f) => (
                  <li key={f} className="st-chip">{f}</li>
                ))}
              </ul>
              <ul className="st-chips" aria-label="Video formats">
                {INPUT_VIDEO.map((f) => (
                  <li key={f} className="st-chip st-chip--video">{f}</li>
                ))}
              </ul>
            </div>
            <div className="st-formats__group">
              <h3 className="st-formats__title">Exports</h3>
              <ul className="st-chips" aria-label="Export formats">
                {OUTPUT.map((f) => (
                  <li key={f} className="st-chip st-chip--out">{f}</li>
                ))}
              </ul>
              <p className="st-formats__note">WAV at 16-bit. MP3 at 128 to 320 kbps.</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
