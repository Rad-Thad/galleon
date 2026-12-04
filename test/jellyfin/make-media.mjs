// The Docker Jellyfin's media, made fresh into MEDIA_DIR: a generated test
// pattern with a tone as the movie and as each episode of one show, and the
// Live TV tuner and guide from the fixtures, the guide timed around now.
//
// The clip is made here rather than downloaded so the suite needs nothing
// from the network but the image, and it is ours to dedicate to the public
// domain. The ffmpeg that makes it is the one inside the pinned Jellyfin
// image, so neither the VM nor the runner needs one of its own.
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CLIP_SECONDS, FIXTURES_DIR, MEDIA_DIR, MOVIE, SHOW, renderGuide } from './lib.mjs'

const media = resolve(MEDIA_DIR)
rmSync(media, { recursive: true, force: true })
const movieDir = join(media, 'movies', MOVIE.folder)
const seasonDir = join(media, 'shows', SHOW.folder, 'Season 01')
const liveDir = join(media, 'livetv')
for (const dir of [movieDir, seasonDir, liveDir]) mkdirSync(dir, { recursive: true })

// The one image compose.yml pins, so the two cannot drift apart.
const image = /^\s*image:\s*(\S+)\s*$/m.exec(readFileSync('test/jellyfin/compose.yml', 'utf8'))?.[1]
if (image === undefined) throw new Error('test/jellyfin/compose.yml names no image')
const clip = join(movieDir, `${MOVIE.folder}.mkv`)
const made = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '--network',
    'none',
    '--user',
    `${process.getuid()}:${process.getgid()}`,
    '--entrypoint',
    '/usr/lib/jellyfin-ffmpeg/ffmpeg',
    '-v',
    `${movieDir}:/out`,
    image,
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=160x120:rate=5',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=22050',
    '-t',
    String(CLIP_SECONDS),
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '40',
    '-c:a',
    'aac',
    '-b:a',
    '16k',
    '-ac',
    '1',
    `/out/${MOVIE.folder}.mkv`
  ],
  { stdio: 'inherit' }
)
if (made.status !== 0) process.exit(1)
for (let n = 1; n <= SHOW.episodes; n++) {
  const e = String(n).padStart(2, '0')
  copyFileSync(clip, join(seasonDir, `${SHOW.folder} S01E${e}.mkv`))
}

copyFileSync(join(FIXTURES_DIR, 'tuner.m3u'), join(liveDir, 'tuner.m3u'))
const guide = readFileSync(join(FIXTURES_DIR, 'guide.xml'), 'utf8')
writeFileSync(join(liveDir, 'guide.xml'), renderGuide(guide, new Date()))
console.log(`media made in ${MEDIA_DIR}`)
