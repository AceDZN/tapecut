// Keep the editor demo small, with identical excerpt boundaries on every stem.
// Needs ffmpeg on PATH. Run: npm run demo:stems
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const output = new URL('public/demo/trust-the-process/', root)
const files = ['0 Lead Vocals.mp3', '1 Drums.mp3', '2 Bass.mp3', '3 Guitar.mp3', '4 Keyboard.mp3']
mkdirSync(output, { recursive: true })

for (const file of files) {
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-i', fileURLToPath(new URL(`public/trust-the-process/${file}`, root)),
    // Seek after decoding: the originals have unreliable MP3 duration headers.
    '-ss', '32', '-t', '64', '-map', '0:a:0', '-map_metadata', '-1',
    '-c:a', 'libmp3lame', '-b:a', '160k', '-write_xing', '1',
    fileURLToPath(new URL(file, output)),
  ])
  console.log(`${file}: 64-second demo excerpt`)
}
