import fs from 'fs';
import { execFile } from 'child_process';
import path from 'path';
import { promisify } from 'util';
import { createGeminiAudioAi, withRetry } from './geminiClient.ts';
import { withNetworkAutoResume } from './networkResilience.ts';
import type { QuizQuestionData, TtsProvider } from '../shared/types.ts';

const execFileAsync = promisify(execFile);
const DEEPGRAM_TIMEOUT_MS = 30_000;

export async function probeAudioDuration(filePath: string): Promise<number> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    filePath,
  ]);
  const val = parseFloat(stdout.trim());
  return Number.isFinite(val) && val > 0 ? val : 4.0;
}

export interface DeepgramTtsConfig {
  endpoint: string;
  model: string;
  queryParams: Record<string, string>;
}

export function selectDeepgramTtsConfig(
  language: string,
  voiceGender: 'female' | 'male',
): DeepgramTtsConfig {
  const lower = language.toLowerCase();
  const isHindi = lower.includes('hindi') || lower.includes('bilingual');
  if (isHindi) {
    return {
      endpoint: 'https://api.deepgram.com/v2/speak',
      model: voiceGender === 'male' ? 'flux-ajay-hi' : 'flux-anjali-hi',
      queryParams: {},
    };
  }
  return {
    endpoint: 'https://api.deepgram.com/v1/speak',
    model: voiceGender === 'male' ? 'aura-2-apollo-en' : 'aura-2-thalia-en',
    queryParams: {
      encoding: 'linear16',
      container: 'wav',
    },
  };
}

export function buildScriptText(q: QuizQuestionData, language: string): string {
  const lower = language.toLowerCase();
  const isHindi = lower.includes('hindi') || lower.includes('bilingual');
  return isHindi
    ? `प्रश्न नंबर ${q.question_number}... ${q.question}`
    : `Question number ${q.question_number}... ${q.question}`;
}

export interface GenerateNarrationInput {
  outputDir: string;
  questions: QuizQuestionData[];
  language: string;
  voiceGender: 'female' | 'male';
  voiceSpeed: number;
  ttsProvider?: TtsProvider;
  deepgramApiKey?: string;
  geminiApiKey?: string;
  forceRegenerate?: boolean;
  onRateLimitWait?: (questionNumber: number, delayMs: number) => Promise<void>;
  onNetworkState?: (paused: boolean, detail: string) => Promise<void>;
  onItemDone?: (
    completed: number,
    total: number,
    questionNumber: number,
    item: GeneratedAudioItem,
  ) => Promise<void>;
}

export interface GeneratedAudioItem {
  questionNumber: number;
  audioPath: string;
  durationSec: number;
}

async function normalizeToWav(
  rawTempPath: string,
  outputPath: string,
  voiceSpeed: number,
): Promise<number> {
  const clampedSpeed = Math.max(0.7, Math.min(1.5, voiceSpeed || 1.0));
  const args = ['-y', '-loglevel', 'error', '-i', rawTempPath];
  if (Math.abs(clampedSpeed - 1.0) > 0.02) {
    args.push('-filter:a', `atempo=${clampedSpeed.toFixed(2)}`);
  }
  args.push('-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', outputPath);

  await execFileAsync('ffmpeg', args, { maxBuffer: 16 * 1024 * 1024 });
  if (fs.existsSync(rawTempPath)) {
    fs.unlinkSync(rawTempPath);
  }
  return probeAudioDuration(outputPath);
}

export async function generateQuestionAudioWithDeepgram(
  q: QuizQuestionData,
  outputPath: string,
  language: string,
  voiceGender: 'female' | 'male',
  voiceSpeed: number,
  onRetryWait?: (delayMs: number) => Promise<void>,
  onNetworkState?: (paused: boolean, detail: string) => Promise<void>,
  apiKeyOverride?: string,
): Promise<number> {
  const apiKey = apiKeyOverride?.trim() || process.env.DEEPGRAM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'DEEPGRAM_API_KEY is not configured. Add DEEPGRAM_API_KEY in AI Studio Settings > Secrets (secure masked box), add your own key in API Keys, or enable Skip Narration.',
    );
  }

  const cfg = selectDeepgramTtsConfig(language, voiceGender);
  const url = new URL(cfg.endpoint);
  url.searchParams.set('model', cfg.model);
  for (const [k, v] of Object.entries(cfg.queryParams)) {
    url.searchParams.set(k, v);
  }

  const scriptText = buildScriptText(q, language).slice(0, 1950);

  let audioBuffer: Buffer | null = null;
  let extHint = '.mp3';

  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await withNetworkAutoResume(
      async () => {
        const response = await fetch(url.toString(), {
          method: 'POST',
          headers: {
            Authorization: `Token ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ text: scriptText }),
          signal: AbortSignal.timeout(DEEPGRAM_TIMEOUT_MS),
        });

        if (response.status === 429) {
          const retryAfterSec = Math.min(
            60,
            Math.max(4, Number(response.headers.get('retry-after')) || 10),
          );
          return { rateLimited: true as const, retryAfterSec, buffer: null, contentType: '' };
        }

        if (response.status === 401 || response.status === 403) {
          const errText = await response.text().catch(() => '');
          throw new Error(
            `Deepgram rejected DEEPGRAM_API_KEY (${errText || `HTTP ${response.status}`}). Update DEEPGRAM_API_KEY in AI Studio Settings > Secrets.`,
          );
        }

        if (response.status >= 500 && response.status <= 504) {
          throw Object.assign(new Error(`Deepgram HTTP ${response.status}`), {
            status: response.status,
          });
        }

        if (!response.ok) {
          const errText = await response.text().catch(() => '');
          throw new Error(
            `Deepgram TTS failed for Q${q.question_number}: ${errText || `HTTP ${response.status}`}`,
          );
        }

        const arrBuf = await response.arrayBuffer();
        const contentType = (response.headers.get('content-type') || '').toLowerCase();
        return {
          rateLimited: false as const,
          retryAfterSec: 0,
          buffer: Buffer.from(arrBuf),
          contentType,
        };
      },
      {
        probeUrl: 'https://api.deepgram.com',
        onPause: async () => {
          if (onNetworkState) {
            await onNetworkState(
              true,
              `Internet connection lost before Q${String(q.question_number).padStart(2, '0')} Deepgram narration — paused. Auto-resuming...`,
            );
          }
        },
        onResume: async () => {
          if (onNetworkState) {
            await onNetworkState(
              false,
              `Connection restored — resuming Deepgram narration at Q${String(q.question_number).padStart(2, '0')}...`,
            );
          }
        },
      },
    );

    if (res.rateLimited) {
      const waitMs = res.retryAfterSec * 1000;
      if (onRetryWait) await onRetryWait(waitMs);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      continue;
    }

    if (res.buffer && res.buffer.length > 0) {
      audioBuffer = res.buffer;
      extHint = res.contentType.includes('wav') ? '.wav' : '.mp3';
      break;
    }
  }

  if (!audioBuffer || audioBuffer.length === 0) {
    throw new Error(`Deepgram TTS returned empty audio for question ${q.question_number}.`);
  }

  const rawTempPath = `${outputPath}.deepgram${extHint}`;
  fs.writeFileSync(rawTempPath, audioBuffer);
  return normalizeToWav(rawTempPath, outputPath, voiceSpeed);
}

export async function generateQuestionAudio(
  q: QuizQuestionData,
  outputPath: string,
  language: string,
  voiceGender: 'female' | 'male',
  voiceSpeed: number,
  onRetryWait?: (delayMs: number) => Promise<void>,
  onNetworkState?: (paused: boolean, detail: string) => Promise<void>,
  ttsProvider?: TtsProvider,
  apiKeys?: { deepgramApiKey?: string; geminiApiKey?: string },
): Promise<number> {
  const effectiveDeepgramKey = apiKeys?.deepgramApiKey?.trim() || process.env.DEEPGRAM_API_KEY?.trim();
  const hasDeepgram = Boolean(effectiveDeepgramKey);
  const selectedProvider: TtsProvider =
    ttsProvider ?? (hasDeepgram ? 'deepgram' : 'gemini');

  if (selectedProvider === 'deepgram') {
    return generateQuestionAudioWithDeepgram(
      q,
      outputPath,
      language,
      voiceGender,
      voiceSpeed,
      onRetryWait,
      onNetworkState,
      effectiveDeepgramKey,
    );
  }

  const effectiveGeminiKey = apiKeys?.geminiApiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (!effectiveGeminiKey) {
    throw new Error('GEMINI_API_KEY is missing in the server environment.');
  }
  const audioClient = createGeminiAudioAi(effectiveGeminiKey);

  const isHindi = language.toLowerCase().includes('hindi') || language.toLowerCase().includes('bilingual');
  const scriptText = buildScriptText(q, language);
  const voiceName = voiceGender === 'male' ? 'Charon' : 'Kore';
  const langCode = isHindi ? 'hi-IN' : 'en-IN';

  const interaction = await withRetry(
    () =>
      audioClient.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: scriptText,
            annotations: [
              {
                type: 'speech_metadata',
                style: 'Clear, engaging Indian news quiz presenter with accurate Hindi and English pronunciation',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: langCode,
              voice: voiceName,
            },
          ],
        },
        store: false,
      }),
    {
      attempts: 3,
      onRetryWait: async (delayMs) => {
        if (onRetryWait) await onRetryWait(delayMs);
      },
      onNetworkPause: async () => {
        if (onNetworkState) {
          await onNetworkState(
            true,
            `Internet connection lost before Q${String(q.question_number).padStart(2, '0')} audio — paused. Auto-resuming...`,
          );
        }
      },
      onNetworkResume: async () => {
        if (onNetworkState) {
          await onNetworkState(
            false,
            `Connection restored — resuming narration at Q${String(q.question_number).padStart(2, '0')}...`,
          );
        }
      },
    },
  );

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error(`TTS returned empty audio for question ${q.question_number}`);
  }

  const wavBuffer = Buffer.from(audio.data, 'base64');
  const rawTempPath = `${outputPath}.raw.wav`;
  fs.writeFileSync(rawTempPath, wavBuffer);

  return normalizeToWav(rawTempPath, outputPath, voiceSpeed);
}

export async function generateAllNarrations(
  input: GenerateNarrationInput,
): Promise<{ items: GeneratedAudioItem[]; combinedAudioPath: string }> {
  fs.mkdirSync(input.outputDir, { recursive: true });
  const items: GeneratedAudioItem[] = [];
  const hasDeepgram = Boolean(
    input.deepgramApiKey?.trim() || process.env.DEEPGRAM_API_KEY?.trim(),
  );
  const effectiveProvider: TtsProvider =
    input.ttsProvider ?? (hasDeepgram ? 'deepgram' : 'gemini');

  for (let i = 0; i < input.questions.length; i++) {
    const q = input.questions[i];
    const qPad = String(q.question_number).padStart(2, '0');
    const wavPath = path.join(input.outputDir, `Q${qPad}.wav`);

    let durationSec: number;
    let calledTtsApi = false;

    // Reuse existing custom uploaded audio if flagged and present on disk
    if (q.audio_path && fs.existsSync(q.audio_path) && q.audio_path.includes('custom_')) {
      if (q.audio_path !== wavPath) {
        await execFileAsync('ffmpeg', [
          '-y',
          '-loglevel',
          'error',
          '-i',
          q.audio_path,
          '-ar',
          '44100',
          '-ac',
          '2',
          '-c:a',
          'pcm_s16le',
          wavPath,
        ]);
      }
      durationSec = await probeAudioDuration(wavPath);
    } else if (!input.forceRegenerate && fs.existsSync(wavPath) && fs.statSync(wavPath).size > 1000) {
      // Checkpoint resume: skip already-synthesized WAV files on retry
      durationSec = await probeAudioDuration(wavPath);
    } else {
      calledTtsApi = true;
      durationSec = await generateQuestionAudio(
        q,
        wavPath,
        input.language,
        input.voiceGender,
        input.voiceSpeed,
        async (delayMs) => {
          if (input.onRateLimitWait) {
            await input.onRateLimitWait(q.question_number, delayMs);
          }
        },
        input.onNetworkState,
        effectiveProvider,
        {
          deepgramApiKey: input.deepgramApiKey,
          geminiApiKey: input.geminiApiKey,
        },
      );
    }

    const item: GeneratedAudioItem = {
      questionNumber: q.question_number,
      audioPath: wavPath,
      durationSec,
    };
    items.push(item);

    if (input.onItemDone) {
      await input.onItemDone(i + 1, input.questions.length, q.question_number, item);
    }

    // Pace consecutive TTS calls to stay comfortably within RPM limits
    if (calledTtsApi && i < input.questions.length - 1) {
      const paceMs = effectiveProvider === 'deepgram' ? 300 : 1500;
      await new Promise((resolve) => setTimeout(resolve, paceMs));
    }
  }

  // Build combined narration MP3 for download
  const concatListPath = path.join(input.outputDir, 'audio_concat.txt');
  const combinedAudioPath = path.join(input.outputDir, 'combined_narration.mp3');
  const lines = items.map((item) => `file '${item.audioPath.replace(/'/g, "'\\''")}'`);
  fs.writeFileSync(concatListPath, lines.join('\n'), 'utf8');

  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      concatListPath,
      '-c:a',
      'libmp3lame',
      '-b:a',
      '192k',
      combinedAudioPath,
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );

  return { items, combinedAudioPath };
}
