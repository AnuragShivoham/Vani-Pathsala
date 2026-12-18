import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildJson2VideoMoviePayload,
  estimateJson2VideoDurationSec,
  estimateQuestionSecForChunking,
  pickAzureVoice,
  renderQuizWithJson2Video,
} from './json2videoRenderer.ts';
import {
  buildXfadeFilterComplex,
  mergeVideoChunksWithTransition,
  mixBgmIntoVideo,
  planChunksByDuration,
  renderQuizVideo,
} from './videoRenderer.ts';
import { renderQuizImages } from './imageRenderer.ts';
import { parseManualMcqInput } from '../shared/quizValidation.ts';
import { DEFAULT_TEMPLATE_CSS, DEFAULT_TEMPLATE_HTML } from '../shared/defaultTemplate.ts';
import { SAMPLE_PREVIEW_QUESTIONS } from '../shared/sampleQuiz.ts';
import { DEFAULT_VIDEO_SETTINGS } from '../shared/types.ts';

const execFileAsync = promisify(execFile);

test('pickAzureVoice maps Hindi and English male/female voices', () => {
  assert.equal(pickAzureVoice('Hindi', 'female'), 'hi-IN-AnanyaNeural');
  assert.equal(pickAzureVoice('Hindi', 'male'), 'hi-IN-MadhurNeural');
  assert.equal(pickAzureVoice('English', 'female'), 'en-IN-NeerjaNeural');
  assert.equal(pickAzureVoice('English', 'male'), 'en-IN-PrabhatNeural');
});

test('buildJson2VideoMoviePayload generates 3 scenes per question plus ending screen under 2MB', () => {
  const questions = SAMPLE_PREVIEW_QUESTIONS.slice(0, 2);
  const payload = buildJson2VideoMoviePayload({
    htmlCode: DEFAULT_TEMPLATE_HTML,
    cssCode: DEFAULT_TEMPLATE_CSS,
    questions,
    totalQuestionsCount: 20,
    includeEndingScreen: true,
    allQuestionsForEnding: SAMPLE_PREVIEW_QUESTIONS,
    pageTitle: 'Current Affairs Quiz',
    quizDate: '2026-12-16',
    quizCategory: 'Current Affairs',
    aspectRatio: '9:16',
    settings: {
      ...DEFAULT_VIDEO_SETTINGS,
      countdownDuration: 5,
      revealDuration: 3,
      showEndingScreen: true,
    },
  });

  assert.equal(payload.resolution, 'custom');
  assert.equal(payload.width, 1080);
  assert.equal(payload.height, 1920);
  // 2 questions * 3 scenes + 1 ending scene = 7 scenes
  assert.equal(payload.scenes.length, 7);

  // Scene 0 has unmarked HTML + Azure voice and reflects totalQuestionsCount=20
  assert.equal(payload.scenes[0].elements[0].type, 'html');
  assert.ok(payload.scenes[0].elements[0].html?.includes('20'));
  assert.equal(payload.scenes[0].elements[1].type, 'voice');
  // Scene 1 has unmarked HTML + 5 countdown timer frames
  assert.equal(payload.scenes[1].duration, 5);
  assert.equal(payload.scenes[1].elements.length, 6);
  // Scene 2 has marked HTML reveal
  assert.equal(payload.scenes[2].duration, 3);
  assert.ok(payload.scenes[2].elements[0].html?.includes('quiz-option-correct'));

  const sizeBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
  assert.ok(sizeBytes < 1_950_000, `Expected payload under 1.95MB, got ${sizeBytes}`);
});

test('estimateJson2VideoDurationSec computes total video length', () => {
  const sec = estimateJson2VideoDurationSec(3, {
    ...DEFAULT_VIDEO_SETTINGS,
    countdownDuration: 10,
    revealDuration: 3,
    showEndingScreen: true,
  });
  // 3 * (5.5 + 10 + 3) + 4 = 59.5 -> 60
  assert.equal(sec, 60);
});

test('planChunksByDuration splits long quiz lists into <=52s chunks without losing items', () => {
  const items = Array.from({ length: 10 }, (_, idx) => ({
    ...SAMPLE_PREVIEW_QUESTIONS[idx % SAMPLE_PREVIEW_QUESTIONS.length],
    question_number: idx + 1,
  }));

  const chunks = planChunksByDuration(
    items,
    (q) => estimateQuestionSecForChunking(q, 'Hindi', DEFAULT_VIDEO_SETTINGS),
    52,
  );

  assert.ok(chunks.length >= 4, `Expected >=4 chunks for 10 questions, got ${chunks.length}`);
  const flattened = chunks.flat();
  assert.equal(flattened.length, 10);
  assert.deepEqual(
    flattened.map((x) => x.question_number),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  );
  for (const chunk of chunks) {
    const chunkDur = chunk.reduce(
      (sum, q) => sum + estimateQuestionSecForChunking(q, 'Hindi', DEFAULT_VIDEO_SETTINGS),
      0,
    );
    assert.ok(chunkDur <= 52, `Expected chunk <= 52s, got ${chunkDur}s`);
  }
});

test('buildXfadeFilterComplex computes sequential xfade + acrossfade offsets', () => {
  const { filterComplex, effectiveTransitionSec } = buildXfadeFilterComplex(
    [40, 42, 38],
    { width: 1080, height: 1920 },
    'slideleft',
    0.6,
  );

  assert.equal(effectiveTransitionSec, 0.6);
  assert.ok(filterComplex.includes('xfade=transition=slideleft:duration=0.60:offset=39.4'));
  assert.ok(filterComplex.includes('xfade=transition=slideleft:duration=0.60:offset=80.8'));
  assert.ok(filterComplex.includes('acrossfade=d=0.60:c1=tri:c2=tri'));

  const direct = buildXfadeFilterComplex([40, 40], { width: 1080, height: 1920 }, 'none', 0.6);
  assert.equal(direct.effectiveTransitionSec, 0);
  assert.ok(direct.filterComplex.includes('concat=n=2:v=1:a=1[vout][aout]'));
});

test('mergeVideoChunksWithTransition merges real MP4 chunks with smooth xfade transition', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-chunk-merge-'));
  try {
    const c1 = path.join(tmpDir, 'c1.mp4');
    const c2 = path.join(tmpDir, 'c2.mp4');
    const merged = path.join(tmpDir, 'merged.mp4');

    await execFileAsync('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=navy:s=360x640:r=30:d=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:d=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2',
      c1,
    ]);
    await execFileAsync('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=gold:s=360x640:r=30:d=2',
      '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=44100:d=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2',
      c2,
    ]);

    const info = await mergeVideoChunksWithTransition({
      chunkPaths: [c1, c2],
      outputVideoPath: merged,
      aspectRatio: '9:16',
      transitionStyle: 'fade',
      transitionDuration: 0.5,
    });

    assert.equal(info.width, 1080);
    assert.equal(info.height, 1920);
    assert.ok(info.durationSec >= 3.2 && info.durationSec <= 3.8, `Expected ~3.5s merged duration, got ${info.durationSec}s`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('mergeVideoChunksWithTransition merges 10+ chunks including silent outro + BGM without OOM', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-chunk-10-'));
  try {
    const chunks: string[] = [];
    for (let i = 0; i < 9; i++) {
      const p = path.join(tmpDir, `c_${i + 1}.mp4`);
      await execFileAsync('ffmpeg', [
        '-y',
        '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=c=#0F2754:s=1080x1920:r=30:d=2.2',
        '-f', 'lavfi', '-i', `sine=frequency=${330 + i * 25}:sample_rate=44100:d=2.2`,
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-ac', '2',
        p,
      ]);
      chunks.push(p);
    }

    // 10th chunk simulates a video-only outro chunk with NO audio stream
    const silentOutro = path.join(tmpDir, 'c_10_silent.mp4');
    await execFileAsync('ffmpeg', [
      '-y',
      '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=#FFCC39:s=1080x1920:r=30:d=2.0',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-an',
      silentOutro,
    ]);
    chunks.push(silentOutro);

    const merged = path.join(tmpDir, 'merged_10.mp4');
    const info = await mergeVideoChunksWithTransition({
      chunkPaths: chunks,
      outputVideoPath: merged,
      aspectRatio: '9:16',
      transitionStyle: 'fade',
      transitionDuration: 0.5,
    });

    assert.equal(info.width, 1080);
    assert.equal(info.height, 1920);
    // 9 * 2.2 + 2.0 - 9 * 0.5 = 21.8 - 4.5 = 17.3s
    assert.ok(info.durationSec >= 16.5 && info.durationSec <= 18.2, `Expected ~17.3s, got ${info.durationSec}s`);

    const bgmOut = path.join(tmpDir, 'merged_bgm.mp4');
    const bgmInfo = await mixBgmIntoVideo({
      inputVideoPath: merged,
      outputVideoPath: bgmOut,
      workDir: tmpDir,
      bgMusicVolume: 0.18,
    });
    assert.equal(bgmInfo.width, 1080);
    assert.equal(bgmInfo.height, 1920);
    assert.ok(bgmInfo.durationSec >= 16.5 && bgmInfo.durationSec <= 18.2);

    // Direct cut ('none') normalization path
    const directOut = path.join(tmpDir, 'merged_none.mp4');
    const directInfo = await mergeVideoChunksWithTransition({
      chunkPaths: chunks.slice(0, 3),
      outputVideoPath: directOut,
      aspectRatio: '9:16',
      transitionStyle: 'none',
    });
    assert.equal(directInfo.width, 1080);
    assert.ok(directInfo.durationSec >= 6.2 && directInfo.durationSec <= 6.9);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('end-to-end Step 1 to Last Step: manual MCQ -> PNG slides -> audio -> chunks -> merged MP4', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-e2e-'));
  try {
    // Step 1: Parse manual MCQs
    const parsed = parseManualMcqInput(
      `Q1. Which mission landed near the lunar south pole?
A) Chandrayaan-3
B) Apollo 11
C) Luna 9
D) Voyager 1
Answer: A
Explanation: ISRO achieved the first soft landing near the lunar south pole.

Q2. What is the currency of Japan?
A) Won
B) Yuan
C) Yen
D) Baht
Answer: C
Explanation: The Japanese Yen is Japan's official currency.`,
      { category: 'Current Affairs', quizDate: '2026-12-18' },
    );
    assert.equal(parsed.questions.length, 2);

    // Step 2: Render unmarked + marked PNGs with Puppeteer
    const imgDir = path.join(tmpDir, 'images');
    const imgs = await renderQuizImages({
      outputDir: imgDir,
      htmlCode: DEFAULT_TEMPLATE_HTML,
      cssCode: DEFAULT_TEMPLATE_CSS,
      questions: parsed.questions,
      pageTitle: 'E2E Quiz',
      quizDate: '2026-12-18',
      quizCategory: 'Current Affairs',
      aspectRatio: '9:16',
    });
    assert.equal(imgs.length, 2);
    for (const item of imgs) {
      assert.ok(fs.statSync(item.unmarkedPath).size > 5000);
      assert.ok(fs.statSync(item.markedPath).size > 5000);
    }

    // Step 3: Create per-question WAV narration tracks
    const audioDir = path.join(tmpDir, 'audio');
    fs.mkdirSync(audioDir, { recursive: true });
    const videoQuestions = [];
    for (let i = 0; i < parsed.questions.length; i++) {
      const wavPath = path.join(audioDir, `Q0${i + 1}.wav`);
      await execFileAsync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-f', 'lavfi', '-i', `sine=frequency=${440 + i * 110}:sample_rate=44100:d=2.0`,
        '-ac', '2', '-c:a', 'pcm_s16le',
        wavPath,
      ]);
      videoQuestions.push({
        data: parsed.questions[i],
        unmarkedPath: imgs[i].unmarkedPath,
        markedPath: imgs[i].markedPath,
        audioPath: wavPath,
        audioDurationSec: 2.0,
      });
    }

    // Step 4-6: Render timer overlays, 60s chunks, transition merge, BGM mix, and ffprobe verification
    const outMp4 = path.join(tmpDir, 'final_quiz.mp4');
    const verified = await renderQuizVideo({
      workDir: path.join(tmpDir, 'work'),
      outputVideoPath: outMp4,
      questions: videoQuestions,
      aspectRatio: '9:16',
      settings: {
        ...DEFAULT_VIDEO_SETTINGS,
        countdownDuration: 3,
        revealDuration: 2,
        audioMode: 'voice_with_bgm',
        transitionStyle: 'fade',
        showEndingScreen: true,
      },
    });

    assert.equal(verified.width, 1080);
    assert.equal(verified.height, 1920);
    // 2 questions * (2s narration + 3s timer + 2s reveal) + 4s ending = ~18s
    assert.ok(verified.durationSec >= 16 && verified.durationSec <= 20, `Expected ~18s E2E MP4, got ${verified.durationSec}s`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('renderQuizWithJson2Video fails clearly when JSON2VIDEO_API_KEY is missing', async () => {
  const prev = process.env.JSON2VIDEO_API_KEY;
  delete process.env.JSON2VIDEO_API_KEY;
  try {
    await assert.rejects(
      () =>
        renderQuizWithJson2Video({
          outputVideoPath: '/tmp/unused.mp4',
          htmlCode: DEFAULT_TEMPLATE_HTML,
          cssCode: DEFAULT_TEMPLATE_CSS,
          questions: SAMPLE_PREVIEW_QUESTIONS.slice(0, 1),
          pageTitle: 'Quiz',
          quizDate: '2026-12-16',
          quizCategory: 'Current Affairs',
          aspectRatio: '9:16',
          settings: DEFAULT_VIDEO_SETTINGS,
        }),
      /Settings > Secrets/,
    );
  } finally {
    if (prev !== undefined) process.env.JSON2VIDEO_API_KEY = prev;
  }
});
