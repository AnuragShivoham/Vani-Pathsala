import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  buildScriptText,
  generateQuestionAudioWithDeepgram,
  selectDeepgramTtsConfig,
} from './ttsEngine.ts';
import {
  buildJson2VideoMoviePayload,
  estimateJson2VideoDurationSec,
} from './json2videoRenderer.ts';
import { buildShotstackChunkPayload } from './shotstackRenderer.ts';
import { renderQuizVideo } from './videoRenderer.ts';
import { renderQuizImages } from './imageRenderer.ts';
import { DEFAULT_TEMPLATE_CSS, DEFAULT_TEMPLATE_HTML } from '../shared/defaultTemplate.ts';
import { SAMPLE_PREVIEW_QUESTIONS } from '../shared/sampleQuiz.ts';
import { DEFAULT_VIDEO_SETTINGS } from '../shared/types.ts';

const execFileAsync = promisify(execFile);

test('selectDeepgramTtsConfig selects Flux /v2/speak for Hindi & Bilingual and Aura-2 /v1/speak for English', () => {
  const hiFemale = selectDeepgramTtsConfig('Hindi', 'female');
  assert.equal(hiFemale.endpoint, 'https://api.deepgram.com/v2/speak');
  assert.equal(hiFemale.model, 'flux-anjali-hi');

  const hiMale = selectDeepgramTtsConfig('Hindi', 'male');
  assert.equal(hiMale.endpoint, 'https://api.deepgram.com/v2/speak');
  assert.equal(hiMale.model, 'flux-ajay-hi');

  const biFemale = selectDeepgramTtsConfig('Bilingual', 'female');
  assert.equal(biFemale.endpoint, 'https://api.deepgram.com/v2/speak');
  assert.equal(biFemale.model, 'flux-anjali-hi');

  const enFemale = selectDeepgramTtsConfig('English', 'female');
  assert.equal(enFemale.endpoint, 'https://api.deepgram.com/v1/speak');
  assert.equal(enFemale.model, 'aura-2-thalia-en');
  assert.equal(enFemale.queryParams.container, 'wav');

  const enMale = selectDeepgramTtsConfig('English', 'male');
  assert.equal(enMale.endpoint, 'https://api.deepgram.com/v1/speak');
  assert.equal(enMale.model, 'aura-2-apollo-en');
});

test('buildScriptText formats Hindi vs English question narration scripts', () => {
  const q = SAMPLE_PREVIEW_QUESTIONS[0];
  assert.ok(buildScriptText(q, 'Hindi').startsWith(`प्रश्न नंबर ${q.question_number}`));
  assert.ok(buildScriptText(q, 'English').startsWith(`Question number ${q.question_number}`));
});

test('generateQuestionAudioWithDeepgram rejects cleanly when DEEPGRAM_API_KEY is missing', async () => {
  const prev = process.env.DEEPGRAM_API_KEY;
  delete process.env.DEEPGRAM_API_KEY;
  try {
    await assert.rejects(
      () =>
        generateQuestionAudioWithDeepgram(
          SAMPLE_PREVIEW_QUESTIONS[0],
          '/tmp/unused-deepgram.wav',
          'Hindi',
          'female',
          1.0,
        ),
      /DEEPGRAM_API_KEY.*Settings > Secrets/,
    );
  } finally {
    if (prev !== undefined) process.env.DEEPGRAM_API_KEY = prev;
  }
});

test('generateQuestionAudioWithDeepgram calls Deepgram /v2/speak for Hindi and normalizes stereo 44.1kHz WAV', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deepgram-tts-test-'));
  const prevKey = process.env.DEEPGRAM_API_KEY;
  const origFetch = globalThis.fetch;

  try {
    const mockRawWav = path.join(tmpDir, 'mock_raw.wav');
    await execFileAsync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=520:sample_rate=24000:d=1.8',
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      mockRawWav,
    ]);
    const wavBytes = fs.readFileSync(mockRawWav);

    let capturedUrl = '';
    let capturedAuth = '';
    let capturedBody = '';

    process.env.DEEPGRAM_API_KEY = 'dg-test-secret-key';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get('Authorization') || '';
      capturedBody = String(init?.body || '');
      return new Response(wavBytes, {
        status: 200,
        headers: { 'content-type': 'audio/wav' },
      });
    }) as typeof fetch;

    const outWav = path.join(tmpDir, 'Q01.wav');
    const dur = await generateQuestionAudioWithDeepgram(
      SAMPLE_PREVIEW_QUESTIONS[0],
      outWav,
      'Hindi',
      'female',
      1.0,
    );

    assert.equal(capturedUrl, 'https://api.deepgram.com/v2/speak?model=flux-anjali-hi');
    assert.equal(capturedAuth, 'Token dg-test-secret-key');
    assert.ok(JSON.parse(capturedBody).text.includes('प्रश्न नंबर'));
    assert.ok(fs.existsSync(outWav));
    assert.ok(dur >= 1.5 && dur <= 2.1, `Expected ~1.8s WAV duration, got ${dur}s`);

    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=sample_rate,channels',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      outWav,
    ]);
    assert.ok(stdout.includes('44100'));
    assert.ok(stdout.includes('2'));
  } finally {
    globalThis.fetch = origFetch;
    if (prevKey === undefined) delete process.env.DEEPGRAM_API_KEY;
    else process.env.DEEPGRAM_API_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('skipNarration omits narration scenes/tracks in JSON2Video and Shotstack payloads', () => {
  const settings = {
    ...DEFAULT_VIDEO_SETTINGS,
    skipNarration: true,
    countdownDuration: 4,
    revealDuration: 2,
    showEndingScreen: true,
  };

  // JSON2Video: 2 questions * 2 scenes (timer + reveal, no voice scene) + 1 ending = 5 scenes
  const j2v = buildJson2VideoMoviePayload({
    htmlCode: DEFAULT_TEMPLATE_HTML,
    cssCode: DEFAULT_TEMPLATE_CSS,
    questions: SAMPLE_PREVIEW_QUESTIONS.slice(0, 2),
    totalQuestionsCount: 2,
    includeEndingScreen: true,
    allQuestionsForEnding: SAMPLE_PREVIEW_QUESTIONS.slice(0, 2),
    pageTitle: 'Silent Quiz',
    quizDate: '2026-12-18',
    quizCategory: 'Current Affairs',
    aspectRatio: '9:16',
    settings,
  });
  assert.equal(j2v.scenes.length, 5);
  assert.equal(
    j2v.scenes.some((s) => s.elements.some((el) => el.type === 'voice')),
    false,
  );
  // 2 * (4 + 2) + 4 = 16s
  assert.equal(estimateJson2VideoDurationSec(2, settings), 16);

  // Shotstack: only 2 tracks (overlays + images, no audio clips track) & starts countdown at t=0
  const shotstack = buildShotstackChunkPayload({
    questions: SAMPLE_PREVIEW_QUESTIONS.slice(0, 2).map((q, i) => ({
      data: q,
      unmarkedUrl: `https://cdn.example.com/u${i + 1}.png`,
      markedUrl: `https://cdn.example.com/m${i + 1}.png`,
      audioUrl: null,
      audioDurationSec: 0,
    })),
    aspectRatio: '9:16',
    settings,
    includeEndingScreen: true,
  });
  assert.equal(shotstack.timeline.tracks.length, 2);
  assert.equal(shotstack.timeline.tracks[1].clips[0].start, 0);
  assert.equal(shotstack.timeline.tracks[1].clips[0].length, 4); // unmarked countdown only
  assert.equal(shotstack.timeline.tracks[1].clips[1].start, 4); // reveal starts at 4s
});

test('renderQuizVideo renders silent-narration MP4 when skipNarration=true and audioPath=null', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-skip-narration-'));
  try {
    const questions = SAMPLE_PREVIEW_QUESTIONS.slice(0, 2);
    const imgs = await renderQuizImages({
      outputDir: path.join(tmpDir, 'images'),
      htmlCode: DEFAULT_TEMPLATE_HTML,
      cssCode: DEFAULT_TEMPLATE_CSS,
      questions,
      pageTitle: 'Silent Skip Test',
      quizDate: '2026-12-18',
      quizCategory: 'Current Affairs',
      aspectRatio: '9:16',
    });

    const outMp4 = path.join(tmpDir, 'skip_narration.mp4');
    const verified = await renderQuizVideo({
      workDir: path.join(tmpDir, 'work'),
      outputVideoPath: outMp4,
      questions: questions.map((q, idx) => ({
        data: q,
        unmarkedPath: imgs[idx].unmarkedPath,
        markedPath: imgs[idx].markedPath,
        audioPath: null,
        audioDurationSec: 0,
      })),
      aspectRatio: '9:16',
      settings: {
        ...DEFAULT_VIDEO_SETTINGS,
        skipNarration: true,
        countdownDuration: 3,
        revealDuration: 2,
        audioMode: 'voice_only',
        transitionStyle: 'fade',
        showEndingScreen: true,
      },
    });

    assert.equal(verified.width, 1080);
    assert.equal(verified.height, 1920);
    // 2 * (3s countdown + 2s reveal) + 4s ending = ~14s
    assert.ok(
      verified.durationSec >= 12.5 && verified.durationSec <= 15.5,
      `Expected ~14s skip-narration MP4, got ${verified.durationSec}s`,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
