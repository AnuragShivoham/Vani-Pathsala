import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { escapeHtml, renderQuizHtml } from '../shared/templateEngine.ts';
import {
  ASPECT_RATIO_DIMENSIONS,
  type AspectRatio,
  type QuizQuestionData,
  type VideoSettingsData,
} from '../shared/types.ts';
import {
  ensureChunkHasAudio,
  mergeVideoChunksWithTransition,
  mixBgmIntoVideo,
  planChunksByDuration,
  verifyMp4WithFfprobe,
} from './videoRenderer.ts';
import { withNetworkAutoResume } from './networkResilience.ts';

const JSON2VIDEO_BASE_URL = 'https://api.json2video.com/v2/movies';
const JSON2VIDEO_SAFE_CHUNK_MAX_SEC = 54;
const FETCH_TIMEOUT_MS = 25_000;
const DOWNLOAD_TIMEOUT_MS = 90_000;

export interface Json2VideoRenderInput {
  outputVideoPath: string;
  workDir?: string;
  customBgmPath?: string | null;
  htmlCode: string;
  cssCode: string;
  questions: QuizQuestionData[];
  totalQuestionsCount?: number;
  includeEndingScreen?: boolean;
  allQuestionsForEnding?: QuizQuestionData[];
  language?: string;
  pageTitle: string;
  quizDate: string;
  quizCategory: string;
  aspectRatio: AspectRatio;
  settings: VideoSettingsData;
  apiKey?: string;
  onProgress?: (
    stage: 'creating_countdown' | 'combining_video' | 'final_export',
    percent: number,
    detail: string,
  ) => Promise<void>;
  onNetworkState?: (paused: boolean, detail: string) => Promise<void>;
}

export interface Json2VideoElement {
  type: 'html' | 'voice';
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  start?: number;
  duration?: number;
  html?: string;
  model?: 'azure';
  voice?: string;
  text?: string;
}

export interface Json2VideoScene {
  duration?: number;
  elements: Json2VideoElement[];
}

export interface Json2VideoMoviePayload {
  resolution: 'custom';
  width: number;
  height: number;
  quality: 'high';
  draft: boolean;
  scenes: Json2VideoScene[];
}

export function pickAzureVoice(language: string, voiceGender: 'female' | 'male'): string {
  const lower = language.toLowerCase();
  const isHindi = lower.includes('hindi') || lower.includes('bilingual');
  if (isHindi) {
    return voiceGender === 'male' ? 'hi-IN-MadhurNeural' : 'hi-IN-AnanyaNeural';
  }
  return voiceGender === 'male' ? 'en-IN-PrabhatNeural' : 'en-IN-NeerjaNeural';
}

export function buildNarrationText(q: QuizQuestionData, language: string): string {
  const lower = language.toLowerCase();
  const isHindi = lower.includes('hindi') || lower.includes('bilingual');
  return isHindi
    ? `प्रश्न नंबर ${q.question_number}... ${q.question}`
    : `Question number ${q.question_number}... ${q.question}`;
}

export function estimateQuestionSecForChunking(
  q: QuizQuestionData,
  language: string,
  settings: VideoSettingsData,
): number {
  const countdown = Math.max(3, Math.min(30, settings.countdownDuration || 10));
  const reveal = Math.max(1, Math.min(10, settings.revealDuration || 3));
  if (settings.skipNarration) {
    return countdown + reveal;
  }
  const text = buildNarrationText(q, language);
  const narrationSec = Math.max(5.5, Math.min(16, Math.ceil(text.length / 11) + 2));
  return narrationSec + countdown + reveal;
}

export function estimateJson2VideoDurationSec(
  questionCount: number,
  settings: VideoSettingsData,
): number {
  const countdown = Math.max(3, Math.min(30, settings.countdownDuration || 10));
  const reveal = Math.max(1, Math.min(10, settings.revealDuration || 3));
  const ending = settings.showEndingScreen ? 4 : 0;
  const narration = settings.skipNarration ? 0 : 5.5;
  return Math.round(questionCount * (narration + countdown + reveal) + ending);
}

function buildCountdownOverlayHtml(
  sec: number,
  total: number,
  dims: { width: number; height: number },
  settings: VideoSettingsData,
): string {
  const sizePx = settings.timerSize === 'lg' ? 148 : settings.timerSize === 'sm' ? 96 : 122;
  let positionCss = 'top: 56px; right: 48px;';
  if (settings.timerPosition === 'bottom-center') {
    positionCss = 'bottom: 64px; left: 50%; transform: translateX(-50%);';
  } else if (settings.timerPosition === 'above-options') {
    positionCss = 'top: 46%; left: 50%; transform: translate(-50%, -50%);';
  }

  const pct = sec / total;
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - pct);

  const timerMarkup =
    settings.timerStyle === 'linear'
      ? `<div style="background:${settings.timerBgColor};border:3px solid ${settings.timerColor};border-radius:18px;padding:14px 24px;min-width:${Math.round(dims.width * 0.48)}px;box-shadow:0 12px 30px rgba(0,0,0,0.45);display:flex;flex-direction:column;gap:10px;"><div style="display:flex;justify-content:space-between;align-items:center;color:#ffffff;font-family:Arial,sans-serif;font-weight:800;font-size:26px;"><span>TIME LEFT</span><span style="color:${settings.timerColor};">${sec}s</span></div><div style="width:100%;height:14px;background:rgba(255,255,255,0.16);border-radius:999px;overflow:hidden;"><div style="width:${(pct * 100).toFixed(1)}%;height:100%;background:${settings.timerColor};border-radius:999px;"></div></div></div>`
      : `<div style="width:${sizePx}px;height:${sizePx}px;border-radius:50%;background:${settings.timerBgColor};box-shadow:0 12px 32px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;position:relative;"><svg width="${sizePx}" height="${sizePx}" viewBox="0 0 100 100" style="transform:rotate(-90deg);"><circle cx="50" cy="50" r="${radius}" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="8" /><circle cx="50" cy="50" r="${radius}" fill="none" stroke="${settings.timerColor}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${dashOffset.toFixed(2)}" /></svg><span style="position:absolute;color:#ffffff;font-family:Arial,sans-serif;font-weight:800;font-size:${Math.round(sizePx * 0.36)}px;">${sec}</span></div>`;

  return `<div style="margin:0;width:${dims.width}px;height:${dims.height}px;background:transparent;position:relative;overflow:hidden;"><div style="position:absolute;${positionCss}">${timerMarkup}</div></div>`;
}

function buildEndingScreenHtml(
  dims: { width: number; height: number },
  settings: VideoSettingsData,
  questions: QuizQuestionData[],
): string {
  const answerItems = questions
    .slice(0, 20)
    .map(
      (q) =>
        `<div style="display:flex;justify-content:space-between;align-items:center;background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.12);border-radius:12px;padding:12px 18px;font-size:24px;"><span style="color:#d0d9ed;font-weight:700;">Q${String(q.question_number).padStart(2, '0')}</span><span style="color:#ffcc39;font-weight:800;">${escapeHtml(q.correct_answer)}</span></div>`,
    )
    .join('');

  return `<div style="margin:0;width:${dims.width}px;height:${dims.height}px;background:#071b43;color:#ffffff;font-family:Arial,'Noto Sans Devanagari',sans-serif;display:flex;align-items:center;justify-content:center;padding:64px;box-sizing:border-box;"><div style="width:100%;max-width:900px;display:flex;flex-direction:column;gap:28px;text-align:center;"><div style="background:#ffcc39;color:#17264a;border-radius:20px;padding:24px;font-size:40px;font-weight:800;">Quiz Completed · ${escapeHtml(settings.channelName || 'Current Affairs Daily')}</div><div style="font-size:28px;color:#d0d9ed;">Total Questions: ${questions.length} · Answer Key Summary</div><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px;">${answerItems}</div></div></div>`;
}

export function buildJson2VideoMoviePayload(
  input: Omit<Json2VideoRenderInput, 'outputVideoPath' | 'onProgress' | 'workDir' | 'customBgmPath'>,
): Json2VideoMoviePayload {
  const dims = ASPECT_RATIO_DIMENSIONS[input.aspectRatio];
  const countdownDuration = Math.max(3, Math.min(30, input.settings.countdownDuration || 10));
  const revealDuration = Math.max(1, Math.min(10, input.settings.revealDuration || 3));
  const resolvedLanguage =
    input.language ??
    (input.quizCategory === 'English' || input.settings.pageTitle.includes('English')
      ? 'English'
      : 'Hindi');
  const voiceId = pickAzureVoice(resolvedLanguage, input.settings.voiceGender);
  const totalQuestions = input.totalQuestionsCount ?? input.questions.length;
  const showEnding = input.includeEndingScreen ?? input.settings.showEndingScreen;
  const endingQuestions = input.allQuestionsForEnding ?? input.questions;

  const scenes: Json2VideoScene[] = [];

  for (const q of input.questions) {
    const unmarkedHtml = renderQuizHtml({
      htmlCode: input.htmlCode,
      cssCode: input.cssCode,
      question: q,
      totalQuestions,
      pageTitle: input.pageTitle,
      quizDate: input.quizDate,
      quizCategory: input.quizCategory,
      mode: 'unmarked',
      showAnswerBadge: true,
      aspectRatio: input.aspectRatio,
      scaleForRender: true,
    });

    const markedHtml = renderQuizHtml({
      htmlCode: input.htmlCode,
      cssCode: input.cssCode,
      question: q,
      totalQuestions,
      pageTitle: input.pageTitle,
      quizDate: input.quizDate,
      quizCategory: input.quizCategory,
      mode: 'marked',
      showAnswerBadge: true,
      aspectRatio: input.aspectRatio,
      scaleForRender: true,
    });

    // Scene 1: Question slide + voice narration (skipped when skipNarration is true)
    if (!input.settings.skipNarration) {
      scenes.push({
        elements: [
          {
            type: 'html',
            x: 0,
            y: 0,
            width: dims.width,
            height: dims.height,
            start: 0,
            duration: -2,
            html: unmarkedHtml,
          },
          {
            type: 'voice',
            model: 'azure',
            voice: voiceId,
            text: buildNarrationText(q, resolvedLanguage),
            start: 0,
            duration: -1,
          },
        ],
      });
    }

    // Scene 2: Unmarked slide + frame-by-frame countdown timer overlays
    const countdownElements: Json2VideoElement[] = [
      {
        type: 'html',
        x: 0,
        y: 0,
        width: dims.width,
        height: dims.height,
        start: 0,
        duration: -2,
        html: unmarkedHtml,
      },
    ];
    for (let idx = 0; idx < countdownDuration; idx++) {
      const sec = countdownDuration - idx;
      countdownElements.push({
        type: 'html',
        x: 0,
        y: 0,
        width: dims.width,
        height: dims.height,
        start: idx,
        duration: 1,
        html: buildCountdownOverlayHtml(sec, countdownDuration, dims, input.settings),
      });
    }
    scenes.push({
      duration: countdownDuration,
      elements: countdownElements,
    });

    // Scene 3: Green-highlighted answer reveal slide
    scenes.push({
      duration: revealDuration,
      elements: [
        {
          type: 'html',
          x: 0,
          y: 0,
          width: dims.width,
          height: dims.height,
          start: 0,
          duration: -2,
          html: markedHtml,
        },
      ],
    });
  }

  if (showEnding) {
    scenes.push({
      duration: 4,
      elements: [
        {
          type: 'html',
          x: 0,
          y: 0,
          width: dims.width,
          height: dims.height,
          start: 0,
          duration: -2,
          html: buildEndingScreenHtml(dims, input.settings, endingQuestions),
        },
      ],
    });
  }

  return {
    resolution: 'custom',
    width: dims.width,
    height: dims.height,
    quality: 'high',
    draft: false,
    scenes,
  };
}

async function renderSingleJson2VideoChunk(params: {
  payload: Json2VideoMoviePayload;
  outputChunkPath: string;
  apiKey: string;
  chunkLabel: string;
  onStatus?: (status: string, attempt: number) => Promise<void>;
  onNetworkState?: (paused: boolean, detail: string) => Promise<void>;
}): Promise<{ durationSec: number; width: number; height: number }> {
  const bodyStr = JSON.stringify(params.payload);
  if (Buffer.byteLength(bodyStr, 'utf8') > 1_950_000) {
    throw new Error(
      `${params.chunkLabel} payload exceeds JSON2Video 2 MB limit. Simplify custom HTML/CSS template or switch to Built-in FFmpeg.`,
    );
  }

  const networkOpts = (phase: string) => ({
    probeUrl: 'https://api.json2video.com',
    onPause: async () => {
      if (params.onNetworkState) {
        await params.onNetworkState(
          true,
          `Internet connection lost while ${phase} ${params.chunkLabel} — paused. Auto-resuming when reconnected...`,
        );
      }
    },
    onResume: async () => {
      if (params.onNetworkState) {
        await params.onNetworkState(
          false,
          `Connection restored — resuming ${params.chunkLabel}...`,
        );
      }
    },
  });

  const maxChunkSubmissions = 2;

  for (let submission = 1; submission <= maxChunkSubmissions; submission++) {
    let createJson: {
      success?: boolean;
      project?: string;
      message?: string;
      error?: string;
    } | null = null;

    for (let rateAttempt = 1; rateAttempt <= 5; rateAttempt++) {
      const result = await withNetworkAutoResume(async () => {
        const createRes = await fetch(JSON2VIDEO_BASE_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': params.apiKey,
          },
          body: bodyStr,
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });

        const parsed = (await createRes.json().catch(() => ({}))) as {
          success?: boolean;
          project?: string;
          message?: string;
          error?: string;
        };

        if (createRes.status === 429) {
          const retryAfter = Number(createRes.headers.get('retry-after')) || 15;
          return { rateLimited: true as const, retryAfterSec: Math.min(60, Math.max(5, retryAfter)), parsed };
        }

        if (!createRes.ok || !parsed.project) {
          if (createRes.status >= 500 && createRes.status <= 504) {
            throw Object.assign(new Error(`HTTP ${createRes.status}`), { status: 503 });
          }
          const detail = parsed.message || parsed.error || `HTTP ${createRes.status}`;
          if (createRes.status === 401 || createRes.status === 403) {
            throw new Error(
              `JSON2Video rejected the API key (${detail}). Check JSON2VIDEO_API_KEY in AI Studio Settings > Secrets.`,
            );
          }
          throw new Error(`JSON2Video ${params.chunkLabel} failed: ${detail}`);
        }

        return { rateLimited: false as const, retryAfterSec: 0, parsed };
      }, networkOpts('submitting'));

      if (result.rateLimited) {
        if (params.onStatus) {
          await params.onStatus(`rate limit pause (${result.retryAfterSec}s)`, rateAttempt);
        }
        await new Promise((resolve) => setTimeout(resolve, result.retryAfterSec * 1000));
        continue;
      }

      createJson = result.parsed;
      break;
    }

    if (!createJson?.project) {
      throw new Error(`JSON2Video ${params.chunkLabel} rate limit persisted. Wait 60 seconds and click Retry.`);
    }

    const j2vProjectId = createJson.project;
    let remoteUrl: string | null = null;
    const maxAttempts = 60; // 4 minutes per <60s chunk before re-submitting once

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 4000));

      const pollJson = await withNetworkAutoResume(async () => {
        const pollRes = await fetch(
          `${JSON2VIDEO_BASE_URL}?project=${encodeURIComponent(j2vProjectId)}`,
          {
            headers: { 'x-api-key': params.apiKey },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          },
        );
        if (pollRes.status === 429 || (pollRes.status >= 500 && pollRes.status <= 504)) {
          throw Object.assign(new Error(`HTTP ${pollRes.status}`), {
            status: pollRes.status === 429 ? 503 : pollRes.status,
          });
        }
        return (await pollRes.json().catch(() => ({}))) as {
          movie?: { status?: string; url?: string; message?: string };
          message?: string;
        };
      }, networkOpts('checking render status of'));

      const status = pollJson.movie?.status ?? 'queued';
      if (status === 'done' && pollJson.movie?.url) {
        remoteUrl = pollJson.movie.url;
        break;
      }
      if (status === 'error') {
        throw new Error(
          `JSON2Video ${params.chunkLabel} failed: ${pollJson.movie?.message || pollJson.message || 'Unknown error'}`,
        );
      }

      if (params.onStatus) {
        await params.onStatus(status, attempt);
      }
    }

    if (!remoteUrl) {
      if (submission < maxChunkSubmissions) {
        if (params.onStatus) {
          await params.onStatus('retrying stalled render', 1);
        }
        continue;
      }
      throw new Error(`JSON2Video ${params.chunkLabel} timed out before completion. Click Retry to resume from this chunk.`);
    }

    const parsedUrl = new URL(remoteUrl);
    const host = parsedUrl.hostname.toLowerCase();
    const isPrivateHost =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host);

    if (parsedUrl.protocol !== 'https:' || isPrivateHost) {
      throw new Error('Invalid or unsafe video download URL returned by JSON2Video.');
    }

    fs.mkdirSync(path.dirname(params.outputChunkPath), { recursive: true });
    await withNetworkAutoResume(async () => {
      const downloadRes = await fetch(parsedUrl.toString(), {
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      if (downloadRes.status >= 500 && downloadRes.status <= 504) {
        throw Object.assign(new Error(`HTTP ${downloadRes.status}`), { status: downloadRes.status });
      }
      if (!downloadRes.ok || !downloadRes.body) {
        throw new Error(
          `Failed to download ${params.chunkLabel} from JSON2Video (HTTP ${downloadRes.status}).`,
        );
      }

      const fileStream = fs.createWriteStream(params.outputChunkPath);
      await pipeline(
        Readable.fromWeb(downloadRes.body as unknown as import('stream/web').ReadableStream),
        fileStream,
      );
    }, networkOpts('downloading'));

    await ensureChunkHasAudio(params.outputChunkPath);
    return verifyMp4WithFfprobe(params.outputChunkPath);
  }

  throw new Error(`JSON2Video ${params.chunkLabel} did not complete.`);
}

export async function renderQuizWithJson2Video(
  input: Json2VideoRenderInput,
): Promise<{ durationSec: number; width: number; height: number }> {
  const apiKey = input.apiKey?.trim() || process.env.JSON2VIDEO_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'JSON2VIDEO_API_KEY is not configured. Add your free JSON2Video API key in AI Studio Settings > Secrets (secure masked input only the server reads) or in API Keys, and retry.',
    );
  }

  const language = input.language ?? 'Hindi';
  const questionChunks = planChunksByDuration(
    input.questions,
    (q) => estimateQuestionSecForChunking(q, language, input.settings),
    JSON2VIDEO_SAFE_CHUNK_MAX_SEC,
  );

  // Check if ending screen fits inside the last chunk under 56s; otherwise add a 4s outro chunk
  const lastChunk = questionChunks[questionChunks.length - 1] ?? [];
  const lastChunkEstSec = lastChunk.reduce(
    (sum, q) => sum + estimateQuestionSecForChunking(q, language, input.settings),
    0,
  );
  const attachEndingToLastChunk =
    Boolean(input.settings.showEndingScreen) && lastChunkEstSec + 4 <= 56;
  const needsSeparateEndingChunk =
    Boolean(input.settings.showEndingScreen) && !attachEndingToLastChunk;

  const totalChunks = questionChunks.length + (needsSeparateEndingChunk ? 1 : 0);

  if (input.onProgress) {
    await input.onProgress(
      'creating_countdown',
      50,
      `Planned ${totalChunks} chunk${totalChunks === 1 ? '' : 's'} (<=60s each) for ${input.questions.length} questions`,
    );
  }

  const workDir = input.workDir ?? path.join(path.dirname(input.outputVideoPath), 'work_j2v');
  const chunksDir = path.join(workDir, 'chunks');
  fs.mkdirSync(chunksDir, { recursive: true });

  const sig = crypto
    .createHash('sha1')
    .update(
      JSON.stringify({
        aspectRatio: input.aspectRatio,
        language,
        pageTitle: input.pageTitle,
        quizDate: input.quizDate,
        quizCategory: input.quizCategory,
        htmlCode: input.htmlCode,
        cssCode: input.cssCode,
        chunkPlan: questionChunks.map((c) => c.map((q) => q.question_number)),
        settings: {
          countdownDuration: input.settings.countdownDuration,
          revealDuration: input.settings.revealDuration,
          skipNarration: Boolean(input.settings.skipNarration),
          timerStyle: input.settings.timerStyle,
          timerPosition: input.settings.timerPosition,
          timerSize: input.settings.timerSize,
          timerColor: input.settings.timerColor,
          timerBgColor: input.settings.timerBgColor,
          voiceGender: input.settings.voiceGender,
          showEndingScreen: input.settings.showEndingScreen,
          channelName: input.settings.channelName,
        },
        questions: input.questions.map((q) => ({
          num: q.question_number,
          q: q.question,
          o: q.options,
          a: q.correct_answer,
        })),
      }),
    )
    .digest('hex')
    .slice(0, 12);

  const manifestPath = path.join(chunksDir, 'j2v_manifest.json');
  let canReuseChunks = false;
  if (fs.existsSync(manifestPath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { sig?: string };
      canReuseChunks = saved.sig === sig;
    } catch {
      canReuseChunks = false;
    }
  }
  if (!canReuseChunks) {
    fs.writeFileSync(manifestPath, JSON.stringify({ sig }), 'utf8');
  }

  const renderedChunkPaths: string[] = [];

  for (let cIdx = 0; cIdx < questionChunks.length; cIdx++) {
    const chunkQuestions = questionChunks[cIdx];
    const isLastQuestionChunk = cIdx === questionChunks.length - 1;
    const chunkFile = path.join(chunksDir, `j2v_chunk_${String(cIdx + 1).padStart(2, '0')}.mp4`);
    const qRange =
      chunkQuestions.length === 1
        ? `Q${chunkQuestions[0].question_number}`
        : `Q${chunkQuestions[0].question_number}–Q${chunkQuestions[chunkQuestions.length - 1].question_number}`;
    const chunkLabel = `Chunk ${cIdx + 1}/${totalChunks} (${qRange})`;

    if (canReuseChunks && fs.existsSync(chunkFile)) {
      try {
        await verifyMp4WithFfprobe(chunkFile);
        renderedChunkPaths.push(chunkFile);
        if (input.onProgress) {
          const pct = Math.round(((cIdx + 1) / totalChunks) * 95);
          await input.onProgress('combining_video', pct, `${chunkLabel} already cached`);
        }
        continue;
      } catch {
        // Re-render incomplete chunk
      }
    }

    if (input.onProgress) {
      const basePct = Math.round((cIdx / totalChunks) * 95);
      await input.onProgress(
        'combining_video',
        basePct,
        `Submitting ${chunkLabel} to JSON2Video...`,
      );
    }

    const payload = buildJson2VideoMoviePayload({
      htmlCode: input.htmlCode,
      cssCode: input.cssCode,
      questions: chunkQuestions,
      totalQuestionsCount: input.questions.length,
      includeEndingScreen: isLastQuestionChunk && attachEndingToLastChunk,
      allQuestionsForEnding: input.questions,
      language,
      pageTitle: input.pageTitle,
      quizDate: input.quizDate,
      quizCategory: input.quizCategory,
      aspectRatio: input.aspectRatio,
      settings: input.settings,
    });

    await renderSingleJson2VideoChunk({
      payload,
      outputChunkPath: chunkFile,
      apiKey,
      chunkLabel,
      onNetworkState: input.onNetworkState,
      onStatus: async (status, attempt) => {
        if (input.onProgress) {
          const startPct = (cIdx / totalChunks) * 95;
          const spanPct = (1 / totalChunks) * 95;
          const pct = Math.min(96, Math.round(startPct + spanPct * Math.min(0.9, attempt * 0.08)));
          await input.onProgress(
            'combining_video',
            pct,
            `${chunkLabel} rendering (${status})...`,
          );
        }
      },
    });

    renderedChunkPaths.push(chunkFile);
    if (input.onProgress) {
      const donePct = Math.round(((cIdx + 1) / totalChunks) * 95);
      await input.onProgress('combining_video', donePct, `${chunkLabel} ready`);
    }
  }

  if (needsSeparateEndingChunk) {
    const chunkIdx = questionChunks.length;
    const chunkFile = path.join(chunksDir, `j2v_chunk_${String(chunkIdx + 1).padStart(2, '0')}.mp4`);
    const chunkLabel = `Chunk ${chunkIdx + 1}/${totalChunks} (Outro Key)`;

    let cachedOutro = false;
    if (canReuseChunks && fs.existsSync(chunkFile)) {
      try {
        await verifyMp4WithFfprobe(chunkFile);
        cachedOutro = true;
      } catch {
        cachedOutro = false;
      }
    }

    if (!cachedOutro) {
      const dims = ASPECT_RATIO_DIMENSIONS[input.aspectRatio];
      const outroPayload: Json2VideoMoviePayload = {
        resolution: 'custom',
        width: dims.width,
        height: dims.height,
        quality: 'high',
        draft: false,
        scenes: [
          {
            duration: 4,
            elements: [
              {
                type: 'html',
                x: 0,
                y: 0,
                width: dims.width,
                height: dims.height,
                start: 0,
                duration: -2,
                html: buildEndingScreenHtml(dims, input.settings, input.questions),
              },
            ],
          },
        ],
      };

      await renderSingleJson2VideoChunk({
        payload: outroPayload,
        outputChunkPath: chunkFile,
        apiKey,
        chunkLabel,
        onNetworkState: input.onNetworkState,
        onStatus: async (status) => {
          if (input.onProgress) {
            await input.onProgress('combining_video', 96, `${chunkLabel} rendering (${status})...`);
          }
        },
      });
    }

    renderedChunkPaths.push(chunkFile);
    if (input.onProgress) {
      await input.onProgress('combining_video', 98, `${chunkLabel} ready`);
    }
  }

  const needsBgm = input.settings.audioMode === 'voice_with_bgm';
  const mergedNoBgmPath = path.join(workDir, 'j2v_merged.mp4');

  await mergeVideoChunksWithTransition({
    chunkPaths: renderedChunkPaths,
    outputVideoPath: needsBgm ? mergedNoBgmPath : input.outputVideoPath,
    aspectRatio: input.aspectRatio,
    transitionStyle: input.settings.transitionStyle ?? 'fade',
    transitionDuration: input.settings.transitionDuration ?? 0.6,
    onProgress: input.onProgress
      ? async (pct, detail) => {
          await input.onProgress!('final_export', pct, detail);
        }
      : undefined,
  });

  if (needsBgm) {
    if (input.onProgress) {
      await input.onProgress('final_export', 85, 'Mixing background music across merged video...');
    }
    return mixBgmIntoVideo({
      inputVideoPath: mergedNoBgmPath,
      outputVideoPath: input.outputVideoPath,
      workDir,
      customBgmPath: input.customBgmPath,
      bgMusicVolume: input.settings.bgMusicVolume,
    });
  }

  return verifyMp4WithFfprobe(input.outputVideoPath);
}
