import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { escapeHtml } from '../shared/templateEngine.ts';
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

export type ShotstackStage = 'v1' | 'stage';

const SHOTSTACK_API_BASE = 'https://api.shotstack.io';
const SHOTSTACK_SAFE_CHUNK_MAX_SEC = 54;
const FETCH_TIMEOUT_MS = 25_000;
const DOWNLOAD_TIMEOUT_MS = 90_000;

export interface ShotstackRenderQuestionInput {
  data: QuizQuestionData;
  unmarkedPath: string;
  markedPath: string;
  audioPath?: string | null;
  audioDurationSec: number;
}

export interface ShotstackRenderInput {
  outputVideoPath: string;
  workDir?: string;
  customBgmPath?: string | null;
  questions: ShotstackRenderQuestionInput[];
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

export interface ShotstackClip {
  asset:
    | {
        type: 'image';
        src: string;
      }
    | {
        type: 'audio';
        src: string;
        volume?: number;
      }
    | {
        type: 'html';
        html: string;
        css?: string;
        width: number;
        height: number;
        background?: string;
      };
  start: number;
  length: number;
  position?: 'center';
}

export interface ShotstackEditPayload {
  timeline: {
    background: string;
    tracks: Array<{ clips: ShotstackClip[] }>;
  };
  output: {
    format: 'mp4';
    fps: number;
    size: {
      width: number;
      height: number;
    };
  };
}

export function getShotstackStageOrder(): ShotstackStage[] {
  const configured = process.env.SHOTSTACK_STAGE?.trim().toLowerCase();
  if (configured === 'stage') return ['stage'];
  if (configured === 'v1' || configured === 'production') return ['v1'];
  // Auto-detect: try v1 production first, fall back to stage sandbox if key is a stage key
  return ['v1', 'stage'];
}

export function isShotstackSecretErrorMessage(message: string): boolean {
  return /(invalid api key|unauthorized|forbidden|unauthenticated|api key|credits|quota|payment required|insufficient)/i.test(
    message,
  );
}

function buildCountdownHtmlClipContent(
  sec: number,
  total: number,
  dims: { width: number; height: number },
  settings: VideoSettingsData,
): { html: string; css: string } {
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

  const inner =
    settings.timerStyle === 'linear'
      ? `<div class="timer-linear"><div class="timer-row"><span>TIME LEFT</span><span class="timer-val">${sec}s</span></div><div class="timer-bar-bg"><div class="timer-bar-fill" style="width:${(pct * 100).toFixed(1)}%;"></div></div></div>`
      : `<div class="timer-circle"><svg width="${sizePx}" height="${sizePx}" viewBox="0 0 100 100" style="transform:rotate(-90deg);"><circle cx="50" cy="50" r="${radius}" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="8" /><circle cx="50" cy="50" r="${radius}" fill="none" stroke="${settings.timerColor}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${dashOffset.toFixed(2)}" /></svg><span class="timer-num">${sec}</span></div>`;

  const css = `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    .stage { width: ${dims.width}px; height: ${dims.height}px; position: relative; background: transparent; overflow: hidden; }
    .anchor { position: absolute; ${positionCss} }
    .timer-linear { background: ${settings.timerBgColor}; border: 3px solid ${settings.timerColor}; border-radius: 18px; padding: 14px 24px; min-width: ${Math.round(dims.width * 0.48)}px; display: flex; flex-direction: column; gap: 10px; }
    .timer-row { display: flex; justify-content: space-between; align-items: center; color: #ffffff; font-family: Arial, sans-serif; font-weight: 800; font-size: 26px; }
    .timer-val { color: ${settings.timerColor}; }
    .timer-bar-bg { width: 100%; height: 14px; background: rgba(255,255,255,0.16); border-radius: 999px; overflow: hidden; }
    .timer-bar-fill { height: 100%; background: ${settings.timerColor}; border-radius: 999px; }
    .timer-circle { width: ${sizePx}px; height: ${sizePx}px; border-radius: 50%; background: ${settings.timerBgColor}; display: flex; align-items: center; justify-content: center; position: relative; }
    .timer-num { position: absolute; color: #ffffff; font-family: Arial, sans-serif; font-weight: 800; font-size: ${Math.round(sizePx * 0.36)}px; }
  `;

  return {
    html: `<div class="stage"><div class="anchor">${inner}</div></div>`,
    css,
  };
}

function buildEndingHtmlClipContent(
  dims: { width: number; height: number },
  settings: VideoSettingsData,
  questions: QuizQuestionData[],
): { html: string; css: string } {
  const answerItems = questions
    .slice(0, 20)
    .map(
      (q) =>
        `<div class="item"><span class="qnum">Q${String(q.question_number).padStart(2, '0')}</span><span class="ans">${escapeHtml(q.correct_answer)}</span></div>`,
    )
    .join('');

  const css = `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    .wrap { width: ${dims.width}px; height: ${dims.height}px; background: #071b43; color: #ffffff; font-family: Arial, sans-serif; display: flex; align-items: center; justify-content: center; padding: 64px; }
    .card { width: 100%; max-width: 900px; display: flex; flex-direction: column; gap: 28px; text-align: center; }
    .banner { background: #ffcc39; color: #17264a; border-radius: 20px; padding: 24px; font-size: 40px; font-weight: 800; }
    .sub { font-size: 28px; color: #d0d9ed; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; }
    .item { display: flex; justify-content: space-between; align-items: center; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.16); border-radius: 12px; padding: 12px 18px; font-size: 24px; }
    .qnum { color: #d0d9ed; font-weight: 700; }
    .ans { color: #ffcc39; font-weight: 800; }
  `;

  return {
    html: `<div class="wrap"><div class="card"><div class="banner">Quiz Completed · ${escapeHtml(settings.channelName || 'Current Affairs Daily')}</div><div class="sub">Total Questions: ${questions.length} · Answer Key Summary</div><div class="grid">${answerItems}</div></div></div>`,
    css,
  };
}

export function buildShotstackChunkPayload(params: {
  questions: Array<{
    data: QuizQuestionData;
    unmarkedUrl: string;
    markedUrl: string;
    audioUrl?: string | null;
    audioDurationSec: number;
  }>;
  aspectRatio: AspectRatio;
  settings: VideoSettingsData;
  includeEndingScreen?: boolean;
  allQuestionsForEnding?: QuizQuestionData[];
}): ShotstackEditPayload {
  const dims = ASPECT_RATIO_DIMENSIONS[params.aspectRatio];
  const countdownSec = Math.max(3, Math.min(30, params.settings.countdownDuration || 10));
  const revealSec = Math.max(1, Math.min(10, params.settings.revealDuration || 3));
  const skipNarration = Boolean(params.settings.skipNarration);

  const overlayClips: ShotstackClip[] = [];
  const slideClips: ShotstackClip[] = [];
  const audioClips: ShotstackClip[] = [];

  let cursor = 0;

  for (const item of params.questions) {
    const hasAudio = !skipNarration && Boolean(item.audioUrl);
    const narrationSec = hasAudio ? Math.max(1, Number((item.audioDurationSec || 5.5).toFixed(2))) : 0;
    const unmarkedLength = Number((narrationSec + countdownSec).toFixed(2));

    // Slide image (unmarked for narration + countdown)
    slideClips.push({
      asset: {
        type: 'image',
        src: item.unmarkedUrl,
      },
      start: Number(cursor.toFixed(2)),
      length: unmarkedLength,
    });

    // Narration audio clip starting with question display
    if (hasAudio && item.audioUrl) {
      audioClips.push({
        asset: {
          type: 'audio',
          src: item.audioUrl,
          volume: 1,
        },
        start: Number(cursor.toFixed(2)),
        length: narrationSec,
      });
    }

    // Countdown timer HTML overlays (1s each, transparent background, top track)
    const timerStartBase = cursor + narrationSec;
    for (let idx = 0; idx < countdownSec; idx++) {
      const sec = countdownSec - idx;
      const overlay = buildCountdownHtmlClipContent(sec, countdownSec, dims, params.settings);
      overlayClips.push({
        asset: {
          type: 'html',
          html: overlay.html,
          css: overlay.css,
          width: dims.width,
          height: dims.height,
        },
        start: Number((timerStartBase + idx).toFixed(2)),
        length: 1,
        position: 'center',
      });
    }

    // Marked reveal image slide
    const revealStart = Number((cursor + unmarkedLength).toFixed(2));
    slideClips.push({
      asset: {
        type: 'image',
        src: item.markedUrl,
      },
      start: revealStart,
      length: revealSec,
    });

    cursor = Number((revealStart + revealSec).toFixed(2));
  }

  if (params.includeEndingScreen) {
    const endingQuestions =
      params.allQuestionsForEnding ?? params.questions.map((q) => q.data);
    const ending = buildEndingHtmlClipContent(dims, params.settings, endingQuestions);
    overlayClips.push({
      asset: {
        type: 'html',
        html: ending.html,
        css: ending.css,
        width: dims.width,
        height: dims.height,
        background: '#071b43',
      },
      start: Number(cursor.toFixed(2)),
      length: 4,
      position: 'center',
    });
  }

  const tracks: Array<{ clips: ShotstackClip[] }> = [];
  if (overlayClips.length > 0) {
    tracks.push({ clips: overlayClips });
  }
  if (slideClips.length > 0) {
    tracks.push({ clips: slideClips });
  }
  if (audioClips.length > 0) {
    tracks.push({ clips: audioClips });
  }

  return {
    timeline: {
      background: '#061024',
      tracks,
    },
    output: {
      format: 'mp4',
      fps: 30,
      size: {
        width: dims.width,
        height: dims.height,
      },
    },
  };
}

function getContentTypeForFile(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.mp4') return 'video/mp4';
  return 'application/octet-stream';
}

function isPrivateOrUnsafeHttpsUrl(rawUrl: string): boolean {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase();
  const isPrivateHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  return parsed.protocol !== 'https:' || isPrivateHost;
}

async function uploadFileToShotstack(params: {
  filePath: string;
  apiKey: string;
  stage: ShotstackStage;
  uploadCache: Map<string, string>;
  manifestPath: string;
  onNetworkState?: (paused: boolean, detail: string) => Promise<void>;
}): Promise<string> {
  const stat = fs.statSync(params.filePath);
  const cacheKey = `${params.stage}:${path.resolve(params.filePath)}:${stat.size}:${Math.floor(stat.mtimeMs)}`;
  const cached = params.uploadCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const networkOpts = (phase: string) => ({
    probeUrl: SHOTSTACK_API_BASE,
    onPause: async () => {
      if (params.onNetworkState) {
        await params.onNetworkState(
          true,
          `Internet connection lost while ${phase} asset to Shotstack — paused. Auto-resuming when reconnected...`,
        );
      }
    },
    onResume: async () => {
      if (params.onNetworkState) {
        await params.onNetworkState(false, 'Connection restored — resuming Shotstack asset upload...');
      }
    },
  });

  const fileBytes = fs.readFileSync(params.filePath);
  const contentType = getContentTypeForFile(params.filePath);

  const signedUpload = await withNetworkAutoResume(async () => {
    const res = await fetch(`${SHOTSTACK_API_BASE}/ingest/${params.stage}/upload`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'x-api-key': params.apiKey,
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    const json = (await res.json().catch(() => ({}))) as {
      data?: { id?: string; attributes?: { url?: string } };
      errors?: Array<{ title?: string; detail?: string }>;
      message?: string;
    };

    if (res.status === 401 || res.status === 403) {
      throw Object.assign(
        new Error(
          `Shotstack rejected SHOTSTACK_API_KEY on ${params.stage} (${json.message || res.status}). Update SHOTSTACK_API_KEY in AI Studio Settings > Secrets.`,
        ),
        { shotstackAuthError: true, status: res.status },
      );
    }

    if (res.status >= 500 && res.status <= 504) {
      throw Object.assign(new Error(`Shotstack ingest HTTP ${res.status}`), { status: res.status });
    }

    if (!res.ok || !json.data?.id || !json.data.attributes?.url) {
      const detail =
        json.errors?.[0]?.detail || json.errors?.[0]?.title || json.message || `HTTP ${res.status}`;
      throw new Error(`Shotstack asset upload init failed: ${detail}`);
    }

    return {
      sourceId: json.data.id,
      signedUrl: json.data.attributes.url,
    };
  }, networkOpts('preparing upload of'));

  await withNetworkAutoResume(async () => {
    const putRes = await fetch(signedUpload.signedUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
      },
      body: fileBytes,
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (putRes.status >= 500 && putRes.status <= 504) {
      throw Object.assign(new Error(`Shotstack S3 PUT HTTP ${putRes.status}`), { status: putRes.status });
    }
    if (!putRes.ok) {
      throw new Error(`Shotstack asset binary upload failed (HTTP ${putRes.status}).`);
    }
  }, networkOpts('uploading'));

  let hostedUrl: string | null = null;
  for (let attempt = 1; attempt <= 20; attempt++) {
    const statusJson = await withNetworkAutoResume(async () => {
      const sRes = await fetch(
        `${SHOTSTACK_API_BASE}/ingest/${params.stage}/sources/${encodeURIComponent(signedUpload.sourceId)}`,
        {
          headers: {
            Accept: 'application/json',
            'x-api-key': params.apiKey,
          },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        },
      );
      if (sRes.status >= 500 && sRes.status <= 504) {
        throw Object.assign(new Error(`Shotstack source poll HTTP ${sRes.status}`), { status: sRes.status });
      }
      return (await sRes.json().catch(() => ({}))) as {
        data?: { attributes?: { status?: string; source?: string; url?: string } };
      };
    }, networkOpts('verifying ingested'));

    const attr = statusJson.data?.attributes;
    const status = attr?.status ?? 'queued';
    if (status === 'ready') {
      hostedUrl = attr?.source || attr?.url || null;
      break;
    }
    if (status === 'failed') {
      throw new Error(`Shotstack failed to ingest ${path.basename(params.filePath)}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }

  if (!hostedUrl) {
    throw new Error(`Timed out waiting for Shotstack to ingest ${path.basename(params.filePath)}.`);
  }

  params.uploadCache.set(cacheKey, hostedUrl);
  try {
    fs.writeFileSync(
      params.manifestPath,
      JSON.stringify(Object.fromEntries(params.uploadCache.entries())),
      'utf8',
    );
  } catch {
    // Non-fatal manifest persistence error
  }
  return hostedUrl;
}

async function resolveWorkingStage(params: {
  apiKey: string;
  probeFilePath?: string;
  onNetworkState?: (paused: boolean, detail: string) => Promise<void>;
}): Promise<ShotstackStage> {
  const candidates = getShotstackStageOrder();
  if (candidates.length === 1) {
    return candidates[0];
  }

  // Probe lightweight GET /render or /sources endpoint on v1 first; if 401/403 try stage
  for (const stage of candidates) {
    const ok = await withNetworkAutoResume(async () => {
      const probeRes = await fetch(`${SHOTSTACK_API_BASE}/edit/${stage}/render`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'x-api-key': params.apiKey,
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (probeRes.status >= 500 && probeRes.status <= 504) {
        throw Object.assign(new Error(`Shotstack probe HTTP ${probeRes.status}`), {
          status: probeRes.status,
        });
      }
      return probeRes.status !== 401 && probeRes.status !== 403;
    }, {
      probeUrl: SHOTSTACK_API_BASE,
      onPause: async () => {
        if (params.onNetworkState) {
          await params.onNetworkState(true, 'Internet connection lost — paused before Shotstack render.');
        }
      },
      onResume: async () => {
        if (params.onNetworkState) {
          await params.onNetworkState(false, 'Connection restored — resuming Shotstack fallback...');
        }
      },
    });

    if (ok) {
      return stage;
    }
  }

  throw new Error(
    'Shotstack rejected SHOTSTACK_API_KEY (401/403 on both v1 and stage). Please update SHOTSTACK_API_KEY in AI Studio Settings > Secrets.',
  );
}

async function renderSingleShotstackChunk(params: {
  payload: ShotstackEditPayload;
  outputChunkPath: string;
  apiKey: string;
  stage: ShotstackStage;
  chunkLabel: string;
  onStatus?: (status: string, attempt: number) => Promise<void>;
  onNetworkState?: (paused: boolean, detail: string) => Promise<void>;
}): Promise<{ durationSec: number; width: number; height: number }> {
  const bodyStr = JSON.stringify(params.payload);

  const networkOpts = (phase: string) => ({
    probeUrl: SHOTSTACK_API_BASE,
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
        await params.onNetworkState(false, `Connection restored — resuming ${params.chunkLabel}...`);
      }
    },
  });

  const maxChunkSubmissions = 2;

  for (let submission = 1; submission <= maxChunkSubmissions; submission++) {
    let renderId: string | null = null;

    for (let rateAttempt = 1; rateAttempt <= 5; rateAttempt++) {
      const result = await withNetworkAutoResume(async () => {
        const res = await fetch(`${SHOTSTACK_API_BASE}/edit/${params.stage}/render`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'x-api-key': params.apiKey,
          },
          body: bodyStr,
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });

        const parsed = (await res.json().catch(() => ({}))) as {
          success?: boolean;
          message?: string;
          id?: string;
          response?: { id?: string; message?: string };
        };

        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('retry-after')) || 15;
          return {
            rateLimited: true as const,
            retryAfterSec: Math.min(60, Math.max(5, retryAfter)),
            renderId: null,
          };
        }

        if (res.status === 401 || res.status === 403 || res.status === 402) {
          const detail = parsed.response?.message || parsed.message || `HTTP ${res.status}`;
          throw new Error(
            `Shotstack ${res.status === 402 ? 'credits exhausted' : 'rejected the API key'} (${detail}). Update SHOTSTACK_API_KEY in AI Studio Settings > Secrets.`,
          );
        }

        if (res.status >= 500 && res.status <= 504) {
          throw Object.assign(new Error(`Shotstack HTTP ${res.status}`), { status: res.status });
        }

        const id = parsed.response?.id || parsed.id || null;
        if (!res.ok || !id) {
          const detail = parsed.response?.message || parsed.message || `HTTP ${res.status}`;
          throw new Error(`Shotstack ${params.chunkLabel} failed: ${detail}`);
        }

        return { rateLimited: false as const, retryAfterSec: 0, renderId: id };
      }, networkOpts('submitting'));

      if (result.rateLimited) {
        if (params.onStatus) {
          await params.onStatus(`rate limit pause (${result.retryAfterSec}s)`, rateAttempt);
        }
        await new Promise((resolve) => setTimeout(resolve, result.retryAfterSec * 1000));
        continue;
      }

      renderId = result.renderId;
      break;
    }

    if (!renderId) {
      throw new Error(
        `Shotstack ${params.chunkLabel} rate limit persisted. Check your Shotstack quota or update SHOTSTACK_API_KEY in AI Studio Settings > Secrets.`,
      );
    }

    let remoteUrl: string | null = null;
    const maxAttempts = 60;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 4000));

      const pollJson = await withNetworkAutoResume(async () => {
        const pollRes = await fetch(
          `${SHOTSTACK_API_BASE}/edit/${params.stage}/render/${encodeURIComponent(renderId)}`,
          {
            headers: {
              Accept: 'application/json',
              'x-api-key': params.apiKey,
            },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          },
        );
        if (pollRes.status === 429 || (pollRes.status >= 500 && pollRes.status <= 504)) {
          throw Object.assign(new Error(`Shotstack poll HTTP ${pollRes.status}`), {
            status: pollRes.status === 429 ? 503 : pollRes.status,
          });
        }
        return (await pollRes.json().catch(() => ({}))) as {
          response?: { status?: string; url?: string; error?: string };
          message?: string;
        };
      }, networkOpts('checking render status of'));

      const status = pollJson.response?.status ?? 'queued';
      if (status === 'done' && pollJson.response?.url) {
        remoteUrl = pollJson.response.url;
        break;
      }
      if (status === 'failed') {
        throw new Error(
          `Shotstack ${params.chunkLabel} failed: ${pollJson.response?.error || pollJson.message || 'Render error'}`,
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
      throw new Error(`Shotstack ${params.chunkLabel} timed out before completion. Click Retry to resume.`);
    }

    if (isPrivateOrUnsafeHttpsUrl(remoteUrl)) {
      throw new Error('Invalid or unsafe video download URL returned by Shotstack.');
    }

    fs.mkdirSync(path.dirname(params.outputChunkPath), { recursive: true });
    await withNetworkAutoResume(async () => {
      const downloadRes = await fetch(remoteUrl!, {
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      if (downloadRes.status >= 500 && downloadRes.status <= 504) {
        throw Object.assign(new Error(`HTTP ${downloadRes.status}`), { status: downloadRes.status });
      }
      if (!downloadRes.ok || !downloadRes.body) {
        throw new Error(
          `Failed to download ${params.chunkLabel} from Shotstack (HTTP ${downloadRes.status}).`,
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

  throw new Error(`Shotstack ${params.chunkLabel} did not complete.`);
}

export async function renderQuizWithShotstack(
  input: ShotstackRenderInput,
): Promise<{ durationSec: number; width: number; height: number }> {
  const apiKey = input.apiKey?.trim() || process.env.SHOTSTACK_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'SHOTSTACK_API_KEY is not configured. Add or update SHOTSTACK_API_KEY in AI Studio Settings > Secrets (secure masked input only the server reads) or in API Keys, and retry.',
    );
  }

  const skipNarration = Boolean(input.settings.skipNarration);
  for (const q of input.questions) {
    if (!fs.existsSync(q.unmarkedPath) || !fs.existsSync(q.markedPath)) {
      throw new Error(`Missing rendered PNGs for Q${q.data.question_number}. Render images first.`);
    }
    if (!skipNarration && (!q.audioPath || !fs.existsSync(q.audioPath))) {
      throw new Error(`Missing narration audio for Q${q.data.question_number}. Generate narration first.`);
    }
  }

  const stage = await resolveWorkingStage({
    apiKey,
    onNetworkState: input.onNetworkState,
  });

  const countdownSec = Math.max(3, Math.min(30, input.settings.countdownDuration || 10));
  const revealSec = Math.max(1, Math.min(10, input.settings.revealDuration || 3));

  const questionChunks = planChunksByDuration(
    input.questions,
    (q) => (skipNarration || !q.audioPath ? 0 : (q.audioDurationSec || 5.5)) + countdownSec + revealSec,
    SHOTSTACK_SAFE_CHUNK_MAX_SEC,
  );

  const lastChunk = questionChunks[questionChunks.length - 1] ?? [];
  const lastChunkEstSec = lastChunk.reduce(
    (sum, q) => sum + ((skipNarration || !q.audioPath ? 0 : (q.audioDurationSec || 5.5)) + countdownSec + revealSec),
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
      55,
      `Planned ${totalChunks} Shotstack chunk${totalChunks === 1 ? '' : 's'} (<=60s each, ${stage}) for ${input.questions.length} questions`,
    );
  }

  const workDir = input.workDir ?? path.join(path.dirname(input.outputVideoPath), 'work_shotstack');
  const chunksDir = path.join(workDir, 'chunks');
  fs.mkdirSync(chunksDir, { recursive: true });

  const uploadManifestPath = path.join(chunksDir, 'shotstack_uploads.json');
  const uploadCache = new Map<string, string>();
  if (fs.existsSync(uploadManifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(uploadManifestPath, 'utf8')) as Record<string, string>;
      for (const [k, v] of Object.entries(parsed)) {
        uploadCache.set(k, v);
      }
    } catch {
      // Ignore corrupt upload cache
    }
  }

  const sig = crypto
    .createHash('sha1')
    .update(
      JSON.stringify({
        stage,
        aspectRatio: input.aspectRatio,
        countdownSec,
        revealSec,
        skipNarration,
        timerStyle: input.settings.timerStyle,
        timerPosition: input.settings.timerPosition,
        timerSize: input.settings.timerSize,
        timerColor: input.settings.timerColor,
        timerBgColor: input.settings.timerBgColor,
        showEndingScreen: input.settings.showEndingScreen,
        channelName: input.settings.channelName,
        chunkPlan: questionChunks.map((c) => c.map((q) => q.data.question_number)),
        questions: input.questions.map((q) => ({
          num: q.data.question_number,
          q: q.data.question,
          a: q.data.correct_answer,
          dur: skipNarration || !q.audioPath ? 0 : q.audioDurationSec,
        })),
      }),
    )
    .digest('hex')
    .slice(0, 12);

  const manifestPath = path.join(chunksDir, 'shotstack_manifest.json');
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
    const chunkFile = path.join(chunksDir, `shotstack_chunk_${String(cIdx + 1).padStart(2, '0')}.mp4`);
    const qRange =
      chunkQuestions.length === 1
        ? `Q${chunkQuestions[0].data.question_number}`
        : `Q${chunkQuestions[0].data.question_number}–Q${chunkQuestions[chunkQuestions.length - 1].data.question_number}`;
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
        `Uploading & submitting ${chunkLabel} to Shotstack...`,
      );
    }

    const uploadedQuestions = [];
    for (const item of chunkQuestions) {
      const [unmarkedUrl, markedUrl, audioUrl] = await Promise.all([
        uploadFileToShotstack({
          filePath: item.unmarkedPath,
          apiKey,
          stage,
          uploadCache,
          manifestPath: uploadManifestPath,
          onNetworkState: input.onNetworkState,
        }),
        uploadFileToShotstack({
          filePath: item.markedPath,
          apiKey,
          stage,
          uploadCache,
          manifestPath: uploadManifestPath,
          onNetworkState: input.onNetworkState,
        }),
        !skipNarration && item.audioPath
          ? uploadFileToShotstack({
              filePath: item.audioPath,
              apiKey,
              stage,
              uploadCache,
              manifestPath: uploadManifestPath,
              onNetworkState: input.onNetworkState,
            })
          : Promise.resolve(null),
      ]);

      uploadedQuestions.push({
        data: item.data,
        unmarkedUrl,
        markedUrl,
        audioUrl,
        audioDurationSec: !skipNarration && item.audioPath ? item.audioDurationSec : 0,
      });
    }

    const payload = buildShotstackChunkPayload({
      questions: uploadedQuestions,
      aspectRatio: input.aspectRatio,
      settings: input.settings,
      includeEndingScreen: isLastQuestionChunk && attachEndingToLastChunk,
      allQuestionsForEnding: input.questions.map((x) => x.data),
    });

    await renderSingleShotstackChunk({
      payload,
      outputChunkPath: chunkFile,
      apiKey,
      stage,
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
            `${chunkLabel} rendering on Shotstack (${status})...`,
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
    const chunkFile = path.join(chunksDir, `shotstack_chunk_${String(chunkIdx + 1).padStart(2, '0')}.mp4`);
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
      const ending = buildEndingHtmlClipContent(
        dims,
        input.settings,
        input.questions.map((x) => x.data),
      );
      const outroPayload: ShotstackEditPayload = {
        timeline: {
          background: '#071b43',
          tracks: [
            {
              clips: [
                {
                  asset: {
                    type: 'html',
                    html: ending.html,
                    css: ending.css,
                    width: dims.width,
                    height: dims.height,
                    background: '#071b43',
                  },
                  start: 0,
                  length: 4,
                  position: 'center',
                },
              ],
            },
          ],
        },
        output: {
          format: 'mp4',
          fps: 30,
          size: { width: dims.width, height: dims.height },
        },
      };

      await renderSingleShotstackChunk({
        payload: outroPayload,
        outputChunkPath: chunkFile,
        apiKey,
        stage,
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
  const mergedNoBgmPath = path.join(workDir, 'shotstack_merged.mp4');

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
