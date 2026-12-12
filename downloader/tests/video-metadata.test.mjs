import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('fetches metadata of the audio-only format, not the default video+audio format', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-metadata-'))
  try {
    const argsFile = path.join(dir, 'args.txt')
    fs.writeFileSync(
      path.join(dir, 'yt-dlp'),
      String.raw`#!/bin/sh
printf '%s\n' "$@" > "${argsFile}"
prev=""
for arg in "$@"; do
  if [ "$prev" = "-f" ] && [ "$arg" = "ba" ]; then
    echo "199;3213680"
    exit 0
  fi
  prev="$arg"
done
echo "199;3213692"
`,
      { mode: 0o755 },
    )
    const script = `
      require('ts-node/register')
      const constants = require('./src/constants')
      constants.DOWNLOAD_TEMP_DIR = process.argv[1]
      const { getVideoMetadata } = require('./src/lib')
      getVideoMetadata('abcdefghijk').then((result) =>
        process.stdout.write(JSON.stringify(result)),
      )
    `
    const child = spawnSync(process.execPath, ['-e', script, dir], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: {
        ...process.env,
        PATH: `${dir}${path.delimiter}${process.env.PATH}`,
      },
      encoding: 'utf8',
    })
    assert.equal(child.status, 0, child.stderr)
    assert.deepEqual(JSON.parse(child.stdout), {
      duration: 199,
      filesizeApprox: 3_213_680,
    })
    const args = fs.readFileSync(argsFile, 'utf8').split('\n')
    assert.equal(args[args.indexOf('-f') + 1], 'ba')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const load = createRequire(import.meta.url)
load('ts-node/register')

/**
 * 保存値と取得値を与えて一次フィルタを実行し、ダウンロード対象になった動画 ID を返す
 */
async function runFilter(previous, fetched) {
  const lib = load('../src/lib')
  const configuration = load('../src/configuration')
  const { ParallelFetchVideoMetadata } = load('../src/main')
  const vid = 'abcdefghijk'
  const methods = [
    mock.method(lib, 'getVideoMetadataStore', () => ({ [vid]: previous })),
    mock.method(lib, 'getVideoMetadata', async () => fetched),
    mock.method(lib, 'getTrack', async () => ({ vid })),
    mock.method(configuration, 'getConfig', () => ({})),
    mock.method(lib, 'getFilename', () => 'track.mp3'),
    mock.method(lib, 'updateTrackTags', () => {}),
    mock.method(fs, 'existsSync', () => true),
  ]
  try {
    const result = await new ParallelFetchVideoMetadata([vid]).runAll(1)
    return result.idsToProcess
  } finally {
    for (const method of methods) method.mock.restore()
  }
}

const base = { duration: 199, filesizeApprox: 3_213_680 }

test('skips a video whose audio metadata is unchanged', async () => {
  assert.deepEqual(await runFilter(base, { ...base }), [])
})

test('processes a video whose duration changed', async () => {
  assert.deepEqual(await runFilter(base, { ...base, duration: 200 }), [
    'abcdefghijk',
  ])
})

test('processes a video whose audio filesize changed', async () => {
  assert.deepEqual(
    await runFilter(base, { ...base, filesizeApprox: 3_213_692 }),
    ['abcdefghijk'],
  )
})
