import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  buildShotstackChunkPayload,
  getShotstackStageOrder,
  renderQuizWithShotstack,
} from './shotstackRenderer.ts';
import { SAMPLE_PREVIEW_QUESTIONS } from '../shared/sampleQuiz.ts';
import { DEFAULT_VIDEO_SETTINGS } from '../shared/types.ts';

const execFileAsync = promisify(execFile);

test('getShotstackStageOrder defaults to v1 -> stage auto-detect and respects SHOTSTACK_STAGE', () => {
  const prev = process.env.SHOTSTACK_STAGE;
  try {
    delete process.env.SHOTSTACK_STAGE;
    assert.deepEqual(getShotstackStageOrder(), ['v1', 'stage']);

    process.env.SHOTSTACK_STAGE = 'stage';
    assert.deepEqual(getShotstackStageOrder(), ['stage']);

    process.env.SHOTSTACK_STAGE = 'v1';
    assert.deepEqual(getShotstackStageOrder(), ['v1']);
  } finally {
    if (prev === undefined) delete process.env.SHOTSTACK_STAGE;
    else process.env.SHOTSTACK_STAGE = prev;
  }
});

test('buildShotstackChunkPayload constructs valid Shotstack timeline without resolution/aspectRatio conflicts', () => {
  const payload = buildShotstackChunkPayload({
    questions: SAMPLE_PREVIEW_QUESTIONS.slice(0, 2).map((q, i) => ({
      data: q,
      unmarkedUrl: `https://cdn.example.com/u${i + 1}.png`,
      markedUrl: `https://cdn.example.com/m${i + 1}.png`,
      audioUrl: `https://cdn.example.com/a${i + 1}.wav`,
      audioDurationSec: 5,
    })),
    aspectRatio: '9:16',
    settings: {
      ...DEFAULT_VIDEO_SETTINGS,
      countdownDuration: 4,
      revealDuration: 2,
      showEndingScreen: true,
    },
    includeEndingScreen: true,
  });

  assert.equal(payload.output.format, 'mp4');
  assert.equal(payload.output.fps, 30);
  assert.deepEqual(payload.output.size, { width: 1080, height: 1920 });
  assert.equal('resolution' in payload.output, false);
  assert.equal('aspectRatio' in payload.output, false);

  // 3 tracks: overlays, slide images, audio clips
  assert.equal(payload.timeline.tracks.length, 3);
  assert.equal(payload.timeline.tracks[0].clips.length, 2 * 4 + 1); // 4 timer frames * 2 Q + ending
  assert.equal(payload.timeline.tracks[1].clips.length, 4); // unmarked + marked * 2
  assert.equal(payload.timeline.tracks[2].clips.length, 2); // 2 audio clips
  assert.equal(payload.timeline.tracks[2].clips[1].start, 11); // Q1 = 5 + 4 + 2 = 11s
});

test('renderQuizWithShotstack fails clearly with Settings > Secrets prompt when SHOTSTACK_API_KEY is missing', async () => {
  const prev = process.env.SHOTSTACK_API_KEY;
  delete process.env.SHOTSTACK_API_KEY;
  try {
    await assert.rejects(
      () =>
        renderQuizWithShotstack({
          outputVideoPath: '/tmp/unused-shotstack.mp4',
          questions: [],
          aspectRatio: '9:16',
          settings: DEFAULT_VIDEO_SETTINGS,
        }),
      /SHOTSTACK_API_KEY.*Settings > Secrets/,
    );
  } finally {
    if (prev !== undefined) process.env.SHOTSTACK_API_KEY = prev;
  }
});

test('renderQuizWithShotstack auto-detects stage key, uploads assets via Ingest, polls render, and produces verified MP4', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shotstack-mock-'));
  const prevKey = process.env.SHOTSTACK_API_KEY;
  const prevStage = process.env.SHOTSTACK_STAGE;
  const origFetch = globalThis.fetch;

  try {
    const imgPath = path.join(tmpDir, 'slide.png');
    const wavPath = path.join(tmpDir, 'audio.wav');
    const sampleMp4 = path.join(tmpDir, 'sample_chunk.mp4');

    fs.writeFileSync(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    await execFileAsync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=44100:d=2',
      '-ac',
      '2',
      '-c:a',
      'pcm_s16le',
      wavPath,
    ]);
    await execFileAsync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=#071b43:s=1080x1920:r=30:d=3',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=stereo:d=3',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      sampleMp4,
    ]);
    const mp4Bytes = fs.readFileSync(sampleMp4);

    process.env.SHOTSTACK_API_KEY = 'sandbox-test-key';
    delete process.env.SHOTSTACK_STAGE;

    let uploadCounter = 0;
    let usedStage = '';

    globalThis.fetch = (async (urlInput: string | URL | Request, init?: RequestInit) => {
      const url = typeof urlInput === 'string' ? urlInput : urlInput instanceof URL ? urlInput.toString() : urlInput.url;

      // Probe /edit/v1/render returns 401 so stage auto-detection selects 'stage'
      if (url === 'https://api.shotstack.io/edit/v1/render' && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ message: 'Invalid API key' }), { status: 401 });
      }
      if (url === 'https://api.shotstack.io/edit/stage/render' && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      if (url === 'https://api.shotstack.io/ingest/stage/upload') {
        uploadCounter++;
        const sid = `src-${uploadCounter}`;
        return new Response(
          JSON.stringify({
            data: { id: sid, attributes: { url: `https://s3.shotstack.io/upload/${sid}` } },
          }),
          { status: 200 },
        );
      }
      if (url.startsWith('https://s3.shotstack.io/upload/')) {
        return new Response('', { status: 200 });
      }
      if (url.startsWith('https://api.shotstack.io/ingest/stage/sources/')) {
        const sid = url.split('/').pop();
        return new Response(
          JSON.stringify({
            data: { attributes: { status: 'ready', source: `https://cdn.shotstack.io/sources/${sid}` } },
          }),
          { status: 200 },
        );
      }
      if (url === 'https://api.shotstack.io/edit/stage/render' && init?.method === 'POST') {
        usedStage = 'stage';
        return new Response(
          JSON.stringify({ success: true, response: { id: 'render-123' } }),
          { status: 201 },
        );
      }
      if (url === 'https://api.shotstack.io/edit/stage/render/render-123') {
        return new Response(
          JSON.stringify({
            success: true,
            response: { status: 'done', url: 'https://cdn.shotstack.io/renders/render-123.mp4' },
          }),
          { status: 200 },
        );
      }
      if (url === 'https://cdn.shotstack.io/renders/render-123.mp4') {
        return new Response(mp4Bytes, { status: 200, headers: { 'Content-Type': 'video/mp4' } });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const outMp4 = path.join(tmpDir, 'out.mp4');
    const verified = await renderQuizWithShotstack({
      outputVideoPath: outMp4,
      workDir: path.join(tmpDir, 'work'),
      questions: [
        {
          data: SAMPLE_PREVIEW_QUESTIONS[0],
          unmarkedPath: imgPath,
          markedPath: imgPath,
          audioPath: wavPath,
          audioDurationSec: 2,
        },
      ],
      aspectRatio: '9:16',
      settings: {
        ...DEFAULT_VIDEO_SETTINGS,
        countdownDuration: 3,
        revealDuration: 2,
        audioMode: 'voice_only',
        showEndingScreen: false,
      },
    });

    assert.equal(usedStage, 'stage');
    assert.equal(uploadCounter, 3); // unmarked PNG + marked PNG + WAV
    assert.equal(verified.width, 1080);
    assert.equal(verified.height, 1920);
    assert.ok(fs.existsSync(outMp4));
  } finally {
    globalThis.fetch = origFetch;
    if (prevKey === undefined) delete process.env.SHOTSTACK_API_KEY;
    else process.env.SHOTSTACK_API_KEY = prevKey;
    if (prevStage === undefined) delete process.env.SHOTSTACK_STAGE;
    else process.env.SHOTSTACK_STAGE = prevStage;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
