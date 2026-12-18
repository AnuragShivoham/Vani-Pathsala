import path from 'path';
import fs from 'fs';
import os from 'os';
import type { JobStageInfo } from '../db/schema.ts';
import {
  createJobRecord,
  getInterruptedJobs,
  getProjectDetailForUser,
  getTemplateByIdForUser,
  getTemplatesForUser,
  replaceQuestionsForProject,
  updateJobRecord,
  updateProjectRecord,
  updateQuestionAssetPaths,
} from '../db/queries.ts';
import { researchAndGenerateQuiz } from './quizGenerator.ts';
import { renderQuizImages } from './imageRenderer.ts';
import { generateAllNarrations, probeAudioDuration } from './ttsEngine.ts';
import { renderQuizVideo } from './videoRenderer.ts';
import { renderQuizWithJson2Video } from './json2videoRenderer.ts';
import { renderQuizWithShotstack } from './shotstackRenderer.ts';
import { formatGeminiError, isRateLimitError } from './geminiErrorUtils.ts';
import { resolveEffectiveApiKeysForUser, type ResolvedApiKeys } from './apiKeyStore.ts';
import { DEFAULT_TEMPLATE_CSS, DEFAULT_TEMPLATE_HTML } from '../shared/defaultTemplate.ts';
import { validateTemplatePlaceholders } from '../shared/templateEngine.ts';
import type { AspectRatio, QuizQuestionData, TtsProvider, VideoEngine, VideoSettingsData } from '../shared/types.ts';

function resolvePrimaryVideoEngine(
  settings: VideoSettingsData,
  keys?: ResolvedApiKeys,
): VideoEngine {
  const hasJ2V = Boolean(keys ? keys.json2video : process.env.JSON2VIDEO_API_KEY?.trim());
  const hasShotstack = Boolean(keys ? keys.shotstack : process.env.SHOTSTACK_API_KEY?.trim());
  if (settings.videoEngine === 'ffmpeg') return 'ffmpeg';
  if (settings.videoEngine === 'shotstack') return 'shotstack';
  if (settings.videoEngine === 'json2video') {
    if (!hasJ2V && hasShotstack) return 'shotstack';
    return 'json2video';
  }
  if (hasJ2V) return 'json2video';
  if (hasShotstack) return 'shotstack';
  return 'ffmpeg';
}

export type PipelineMode =
  | 'full'
  | 'images_only'
  | 'audio_only'
  | 'video_only'
  | 'resume_from_images'
  | 'resume_from_audio';

export interface PipelineOptions {
  forceRegenerateAudio?: boolean;
  skipExistingImages?: boolean;
}

export const DATA_ROOT =
  process.env.DATA_DIR?.trim() ||
  (process.env.NODE_ENV === 'production'
    ? path.join(os.tmpdir(), 'quiz-video-studio', 'projects')
    : path.resolve(process.cwd(), 'data', 'projects'));

export function getProjectDirs(projectId: number) {
  const base = path.join(DATA_ROOT, String(projectId));
  return {
    base,
    images: path.join(base, 'images'),
    audio: path.join(base, 'audio'),
    video: path.join(base, 'video'),
    work: path.join(base, 'work'),
  };
}

export function buildPipelineStages(
  questionCount: number,
  mode: PipelineMode,
  opts?: { skipNarration?: boolean; ttsProvider?: TtsProvider },
): JobStageInfo[] {
  const narrationLabel = opts?.skipNarration
    ? 'Narration step (skipped)'
    : (opts?.ttsProvider ?? 'deepgram') === 'deepgram'
      ? `Generating ${questionCount} Deepgram narrations`
      : `Generating ${questionCount} Hindi narrations`;

  const all: JobStageInfo[] = [
    { key: 'researching', label: 'Researching current affairs', status: 'pending', progress: 0 },
    { key: 'generating_mcqs', label: `Generating ${questionCount} MCQs`, status: 'pending', progress: 0 },
    { key: 'verifying_answers', label: 'Verifying answers & sources', status: 'pending', progress: 0 },
    { key: 'rendering_images', label: `Rendering ${questionCount * 2} PNG images`, status: 'pending', progress: 0 },
    { key: 'generating_audio', label: narrationLabel, status: 'pending', progress: 0 },
    { key: 'creating_countdown', label: 'Planning 60s chunks & timer overlays', status: 'pending', progress: 0 },
    { key: 'combining_video', label: 'Rendering 60s video chunks', status: 'pending', progress: 0 },
    { key: 'final_export', label: 'Merging chunks with transition & MP4 export', status: 'pending', progress: 0 },
  ];

  if (mode === 'images_only') {
    return [all[3]];
  }
  if (mode === 'audio_only') {
    return [all[4]];
  }
  if (mode === 'video_only') {
    return all.slice(5);
  }
  if (mode === 'resume_from_images') {
    return all.slice(3);
  }
  if (mode === 'resume_from_audio') {
    return all.slice(4);
  }
  return all;
}

const STAGE_WEIGHTS_FFMPEG: Record<string, number> = {
  researching: 10,
  generating_mcqs: 12,
  verifying_answers: 6,
  rendering_images: 20,
  generating_audio: 20,
  creating_countdown: 4,
  combining_video: 20,
  final_export: 8,
};

const STAGE_WEIGHTS_JSON2VIDEO: Record<string, number> = {
  researching: 8,
  generating_mcqs: 10,
  verifying_answers: 4,
  rendering_images: 16,
  generating_audio: 2,
  creating_countdown: 3,
  combining_video: 47,
  final_export: 10,
};

export function computeOverallPercent(stages: JobStageInfo[], useJson2Video = false): number {
  const weights = useJson2Video ? STAGE_WEIGHTS_JSON2VIDEO : STAGE_WEIGHTS_FFMPEG;
  let totalWeight = 0;
  let completedWeight = 0;
  for (const st of stages) {
    const w = weights[st.key] ?? 10;
    totalWeight += w;
    if (st.status === 'completed') {
      completedWeight += w;
    } else if (st.status === 'in_progress' || st.status === 'paused') {
      completedWeight += (w * st.progress) / 100;
    }
  }
  if (totalWeight === 0) return 0;
  return Math.min(100, Math.round((completedWeight / totalWeight) * 100));
}

interface JobEtaState {
  stageKey: string;
  stageStartedAtMs: number;
  remainingSec: number | null;
  updatedAtMs: number;
  lastChunkIdx: number;
  chunkStartedAtMs: number;
  completedChunkDurationsSec: number[];
}

const activeInMemoryJobIds = new Set<number>();
const recoveringJobIds = new Set<number>();
const jobEtaMap = new Map<number, JobEtaState>();

export function isJobActiveInMemory(jobId: number): boolean {
  return activeInMemoryJobIds.has(jobId) || recoveringJobIds.has(jobId);
}

function updateJobEta(
  jobId: number,
  stageKey: string,
  stageProgress: number,
  detailText: string | undefined,
  questionCount: number,
  useJson2Video: boolean,
) {
  const now = Date.now();
  const prev = jobEtaMap.get(jobId);
  const state: JobEtaState = prev ?? {
    stageKey,
    stageStartedAtMs: now,
    remainingSec: null,
    updatedAtMs: now,
    lastChunkIdx: 0,
    chunkStartedAtMs: now,
    completedChunkDurationsSec: [],
  };

  if (state.stageKey !== stageKey) {
    state.stageKey = stageKey;
    state.stageStartedAtMs = now;
    state.lastChunkIdx = 0;
    state.chunkStartedAtMs = now;
  }

  let nextEst: number | null = state.remainingSec;

  if (stageKey === 'rendering_images') {
    const elapsed = (now - state.stageStartedAtMs) / 1000;
    const perImgRemain =
      stageProgress >= 10
        ? Math.round((elapsed / stageProgress) * (100 - stageProgress))
        : Math.max(5, Math.round(questionCount * 0.9));
    const afterImgs = useJson2Video ? Math.ceil(questionCount / 2) * 19 + 14 : questionCount * 6 + 20;
    nextEst = Math.max(5, perImgRemain + afterImgs);
  } else if (stageKey === 'generating_audio') {
    const elapsed = (now - state.stageStartedAtMs) / 1000;
    const audioRemain =
      stageProgress >= 10
        ? Math.round((elapsed / stageProgress) * (100 - stageProgress))
        : Math.max(8, questionCount * 3);
    nextEst = Math.max(5, audioRemain + questionCount * 4 + 15);
  } else if (stageKey === 'creating_countdown') {
    const chunkMatch = detailText?.match(/Planned (\d+) chunk/);
    const plannedChunks = chunkMatch ? parseInt(chunkMatch[1], 10) : Math.max(1, Math.ceil(questionCount / 2));
    nextEst = Math.max(15, plannedChunks * 19 + 12);
  } else if (stageKey === 'combining_video') {
    const chunkMatch = detailText?.match(/Chunk (\d+)\/(\d+)/);
    if (chunkMatch) {
      const chunkIdx = parseInt(chunkMatch[1], 10);
      const totalChunks = parseInt(chunkMatch[2], 10);
      const isCached = Boolean(detailText?.includes('already cached'));
      const isReady = Boolean(detailText?.endsWith('ready'));

      if (chunkIdx > state.lastChunkIdx) {
        if (state.lastChunkIdx > 0 && !isCached) {
          const prevDur = (now - state.chunkStartedAtMs) / 1000;
          if (prevDur >= 3 && prevDur <= 240) {
            state.completedChunkDurationsSec.push(prevDur);
          }
        }
        state.lastChunkIdx = chunkIdx;
        state.chunkStartedAtMs = now;
      }

      if (isReady && !isCached) {
        const dur = (now - state.chunkStartedAtMs) / 1000;
        if (dur >= 3 && dur <= 240) {
          state.completedChunkDurationsSec.push(dur);
        }
        state.chunkStartedAtMs = now;
      }

      const avgChunkSec =
        state.completedChunkDurationsSec.length > 0
          ? state.completedChunkDurationsSec.reduce((a, b) => a + b, 0) /
            state.completedChunkDurationsSec.length
          : 19;

      if (isReady || isCached) {
        const remainingChunks = Math.max(0, totalChunks - chunkIdx);
        nextEst = Math.max(6, Math.round(remainingChunks * avgChunkSec + 12));
      } else {
        const inProgressElapsed = (now - state.chunkStartedAtMs) / 1000;
        const currentChunkRem = Math.max(3, avgChunkSec - inProgressElapsed);
        const futureChunks = Math.max(0, totalChunks - chunkIdx);
        nextEst = Math.max(6, Math.round(currentChunkRem + futureChunks * avgChunkSec + 12));
      }
    } else {
      const elapsed = (now - state.stageStartedAtMs) / 1000;
      if (stageProgress >= 10) {
        nextEst = Math.max(6, Math.round((elapsed / stageProgress) * (100 - stageProgress) + 12));
      }
    }
  } else if (stageKey === 'final_export') {
    nextEst = Math.max(3, Math.round(((100 - stageProgress) / 100) * 16));
  }

  state.remainingSec = nextEst;
  state.updatedAtMs = now;
  jobEtaMap.set(jobId, state);
}

export function getEstimatedRemainingSec(job: {
  id: number;
  status: string;
  progressPercent: number;
  startedAt: Date;
}): number | null {
  if (job.status !== 'running') {
    return null;
  }
  const entry = jobEtaMap.get(job.id);
  if (entry && entry.remainingSec !== null) {
    const elapsedSinceUpdate = Math.floor((Date.now() - entry.updatedAtMs) / 1000);
    return Math.max(4, entry.remainingSec - Math.max(0, elapsedSinceUpdate));
  }
  return null;
}

function mapDbQuestionToData(row: {
  id: number;
  questionNumber: number;
  question: string;
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  correctAnswer: string;
  explanation: string;
  category: string;
  sourceUrl: string;
  publishedDate: string;
  verificationStatus: string;
  verificationNote: string | null;
  unmarkedImagePath: string | null;
  markedImagePath: string | null;
  audioPath: string | null;
  audioDurationSec: string | null;
}): QuizQuestionData {
  return {
    id: row.id,
    question_number: row.questionNumber,
    question: row.question,
    options: {
      A: row.optionA,
      B: row.optionB,
      C: row.optionC,
      D: row.optionD,
    },
    correct_answer: row.correctAnswer as 'A' | 'B' | 'C' | 'D',
    explanation: row.explanation,
    category: row.category,
    source_url: row.sourceUrl,
    published_date: row.publishedDate,
    verification_status: row.verificationStatus as 'verified' | 'uncertain' | 'edited',
    verification_note: row.verificationNote ?? undefined,
    unmarked_image_path: row.unmarkedImagePath,
    marked_image_path: row.markedImagePath,
    audio_path: row.audioPath,
    audio_duration_sec: row.audioDurationSec,
  };
}

export function inferResumePipeline(
  detail: NonNullable<Awaited<ReturnType<typeof getProjectDetailForUser>>>,
  prevStages?: JobStageInfo[],
): { mode: PipelineMode; options: PipelineOptions } {
  const settings = detail.project.settingsJson as VideoSettingsData;
  const usesJson2Video = resolvePrimaryVideoEngine(settings) === 'json2video';
  const skipNarration = Boolean(settings.skipNarration);

  const hasQuestions = detail.questions.length > 0;
  const hasImages =
    hasQuestions &&
    detail.questions.every(
      (q) =>
        Boolean(q.unmarkedImagePath && q.markedImagePath) &&
        fs.existsSync(q.unmarkedImagePath!) &&
        fs.existsSync(q.markedImagePath!),
    );
  const hasAudio =
    hasQuestions &&
    detail.questions.every((q) => Boolean(q.audioPath) && fs.existsSync(q.audioPath!));

  let mode: PipelineMode;
  let options: PipelineOptions = {
    forceRegenerateAudio: false,
    skipExistingImages: true,
  };

  if (!hasQuestions) {
    mode = 'full';
    options = { forceRegenerateAudio: false, skipExistingImages: false };
  } else if (prevStages && prevStages.length === 1) {
    const stageKey = prevStages[0]?.key;
    if (stageKey === 'generating_audio') {
      mode = 'audio_only';
    } else if (stageKey === 'rendering_images') {
      mode = 'images_only';
    } else {
      mode = 'video_only';
    }
  } else if (usesJson2Video || skipNarration) {
    mode = hasImages ? 'video_only' : 'resume_from_images';
  } else if (hasImages && hasAudio) {
    mode = 'video_only';
  } else if (hasImages) {
    mode = 'resume_from_audio';
  } else {
    mode = 'resume_from_images';
  }

  return { mode, options };
}

export async function startProjectPipelineJob(
  projectId: number,
  userId: number,
  mode: PipelineMode,
  options: PipelineOptions = {},
) {
  const detail = await getProjectDetailForUser(projectId, userId);
  if (!detail) {
    throw new Error('Project not found.');
  }
  const { project } = detail;
  const settings = project.settingsJson as VideoSettingsData;
  const stages = buildPipelineStages(project.questionCount, mode, {
    skipNarration: Boolean(settings.skipNarration),
    ttsProvider: settings.ttsProvider,
  });
  const job = await createJobRecord(projectId, userId, stages);
  await updateProjectRecord(projectId, userId, { status: 'running' });

  // Execute pipeline asynchronously in background
  void executePipelineJob(job.id, projectId, userId, mode, options);
  return job;
}

export async function resumeInterruptedJobInPlace(jobId: number): Promise<boolean> {
  if (activeInMemoryJobIds.has(jobId) || recoveringJobIds.has(jobId)) {
    return false;
  }
  recoveringJobIds.add(jobId);

  try {
    const interrupted = await getInterruptedJobs();
    const jobRow = interrupted.find((j) => j.id === jobId);
    if (!jobRow) {
      return false;
    }

    const detail = await getProjectDetailForUser(jobRow.projectId, jobRow.userId);
    if (!detail) {
      await updateJobRecord(jobId, {
        status: 'failed',
        errorMessage: 'Project was deleted while job was running.',
        finishedAt: new Date(),
      });
      return false;
    }

    const { mode, options } = inferResumePipeline(detail, jobRow.stagesJson);
    const fullStages = buildPipelineStages(detail.project.questionCount, 'full');
    const prevByKey = new Map(jobRow.stagesJson.map((s) => [s.key, s]));
    const modeStageKeys = new Set(buildPipelineStages(detail.project.questionCount, mode).map((s) => s.key));

    // Preserve any completed stages from the interrupted job so the UI doesn't jump backwards
    const displayStages = fullStages
      .filter((s) => prevByKey.has(s.key) || modeStageKeys.has(s.key))
      .map((s) => {
        const prev = prevByKey.get(s.key);
        if (prev && prev.status === 'completed') {
          return prev;
        }
        return s;
      });

    await updateJobRecord(jobId, {
      status: 'running',
      errorMessage: null,
      finishedAt: null,
      stagesJson: displayStages,
    });
    await updateProjectRecord(jobRow.projectId, jobRow.userId, { status: 'running' });

    console.log(`Auto-resuming interrupted job #${jobId} (project #${jobRow.projectId}, mode=${mode})`);
    void executePipelineJob(jobId, jobRow.projectId, jobRow.userId, mode, options, displayStages);
    return true;
  } catch (err) {
    console.error(`Failed to resume interrupted job #${jobId}:`, err);
    return false;
  } finally {
    recoveringJobIds.delete(jobId);
  }
}

export async function recoverInterruptedJobsOnStartup() {
  try {
    const interrupted = await getInterruptedJobs();
    if (interrupted.length === 0) return;

    const latestByProject = new Map<number, typeof interrupted[number]>();
    for (const job of interrupted) {
      if (!latestByProject.has(job.projectId)) {
        latestByProject.set(job.projectId, job);
      } else {
        await updateJobRecord(job.id, {
          status: 'failed',
          errorMessage: 'Superseded by a newer pipeline job.',
          finishedAt: new Date(),
        });
      }
    }

    for (const job of latestByProject.values()) {
      void resumeInterruptedJobInPlace(job.id);
    }
  } catch (err) {
    console.warn(
      'Skipping startup job recovery (database not ready):',
      err instanceof Error ? err.message : err,
    );
  }
}

async function resolveTemplateForProject(userId: number, templateId?: number | null) {
  if (templateId) {
    const t = await getTemplateByIdForUser(templateId, userId);
    if (t) return { htmlCode: t.htmlCode, cssCode: t.cssCode };
  }
  const list = await getTemplatesForUser(userId);
  const def = list.find((t) => t.isDefault) ?? list[0];
  if (def) return { htmlCode: def.htmlCode, cssCode: def.cssCode };
  return { htmlCode: DEFAULT_TEMPLATE_HTML, cssCode: DEFAULT_TEMPLATE_CSS };
}

async function executePipelineJob(
  jobId: number,
  projectId: number,
  userId: number,
  mode: PipelineMode,
  options: PipelineOptions = {},
  initialStages?: JobStageInfo[],
) {
  if (activeInMemoryJobIds.has(jobId)) {
    return;
  }
  activeInMemoryJobIds.add(jobId);

  const detail = await getProjectDetailForUser(projectId, userId);
  if (!detail) {
    activeInMemoryJobIds.delete(jobId);
    return;
  }
  const { project } = detail;
  const userKeys = await resolveEffectiveApiKeysForUser(userId);
  const settings = project.settingsJson as VideoSettingsData;
  const skipNarration = Boolean(settings.skipNarration);
  const resolvedTtsProvider: TtsProvider =
    settings.ttsProvider ?? (userKeys.deepgram ? 'deepgram' : 'gemini');
  const primaryEngine = resolvePrimaryVideoEngine(settings, userKeys);
  const useJson2Video = primaryEngine === 'json2video';
  const useShotstackDirect = primaryEngine === 'shotstack';
  const useCloudTimeline = useJson2Video || useShotstackDirect;
  const stages = initialStages
    ? [...initialStages]
    : buildPipelineStages(project.questionCount, mode, {
        skipNarration,
        ttsProvider: resolvedTtsProvider,
      });
  const dirs = getProjectDirs(projectId);

  const setStage = async (
    key: string,
    status: JobStageInfo['status'],
    progress: number,
    detailText?: string,
  ) => {
    const idx = stages.findIndex((s) => s.key === key);
    if (idx !== -1) {
      for (let i = 0; i < idx; i++) {
        if (stages[i].status !== 'completed') {
          stages[i].status = 'completed';
          stages[i].progress = 100;
        }
      }
      stages[idx] = {
        ...stages[idx],
        status,
        progress,
        detail: detailText,
      };
    }
    if (status === 'in_progress') {
      updateJobEta(jobId, key, progress, detailText, project.questionCount, useCloudTimeline);
    }
    const overall = computeOverallPercent(stages, useCloudTimeline);
    await updateJobRecord(jobId, {
      status: status === 'paused' ? 'paused' : 'running',
      currentStage: key,
      progressPercent: overall,
      stagesJson: [...stages],
    });
  };

  const setNetworkPaused = async (paused: boolean, detailText: string) => {
    const idx = stages.findIndex((s) => s.status === 'in_progress' || s.status === 'paused');
    if (idx !== -1) {
      stages[idx] = {
        ...stages[idx],
        status: paused ? 'paused' : 'in_progress',
        detail: detailText,
      };
    }
    const currentKey = idx !== -1 ? stages[idx].key : stages[0]?.key || 'researching';
    await updateJobRecord(jobId, {
      status: paused ? 'paused' : 'running',
      currentStage: currentKey,
      progressPercent: computeOverallPercent(stages, useCloudTimeline),
      stagesJson: [...stages],
    });
  };

  try {
    let currentQuestions: QuizQuestionData[] = detail.questions.map(mapDbQuestionToData);

    // 1-3: Research, Generate, Verify MCQs (if full mode or no questions yet)
    if (mode === 'full') {
      const generated = await researchAndGenerateQuiz({
        prompt: project.prompt,
        quizDate: project.quizDate,
        language: project.language,
        category: project.category,
        questionCount: project.questionCount,
        apiKey: userKeys.gemini,
        onProgress: async (stage, msg) => {
          await setStage(stage, 'in_progress', 50, msg);
        },
        onNetworkState: setNetworkPaused,
      });
      await setStage('researching', 'completed', 100);
      await setStage('generating_mcqs', 'completed', 100);
      await setStage('verifying_answers', 'completed', 100, `Verified ${generated.questions.length} MCQs`);

      const savedRows = await replaceQuestionsForProject(projectId, generated.questions);
      currentQuestions = savedRows.map(mapDbQuestionToData);
      await updateProjectRecord(projectId, userId, { questionCount: currentQuestions.length });
    }

    if (currentQuestions.length === 0) {
      throw new Error('No questions found in project. Generate or add questions first.');
    }

    // Validate template placeholders before rendering
    const tpl = await resolveTemplateForProject(userId, project.templateId);
    const validation = validateTemplatePlaceholders(tpl.htmlCode);
    if (!validation.valid) {
      throw new Error(`Template missing required placeholders: ${validation.missing.join(', ')}`);
    }

    // 4: Render 40 PNG images
    if (mode === 'full' || mode === 'images_only' || mode === 'resume_from_images') {
      await setStage('rendering_images', 'in_progress', 0, 'Starting headless Chromium renderer...');
      const renderedImgs = await renderQuizImages({
        outputDir: dirs.images,
        htmlCode: tpl.htmlCode,
        cssCode: tpl.cssCode,
        questions: currentQuestions,
        pageTitle: settings.pageTitle || 'Current Affairs Quiz',
        quizDate: project.quizDate,
        quizCategory: project.category,
        aspectRatio: project.aspectRatio as AspectRatio,
        showAnswerBadge: true,
        skipExisting: Boolean(options.skipExistingImages),
        onItemDone: async (done, total, qNum) => {
          const pct = Math.round((done / total) * 100);
          await setStage('rendering_images', 'in_progress', pct, `Rendered Q${String(qNum).padStart(2, '0')} (${done}/${total} PNGs)`);
        },
        onQuestionDone: async (item) => {
          const q = currentQuestions.find((x) => x.question_number === item.questionNumber);
          if (q) {
            q.unmarked_image_path = item.unmarkedPath;
            q.marked_image_path = item.markedPath;
          }
          await updateQuestionAssetPaths(projectId, item.questionNumber, {
            unmarkedImagePath: item.unmarkedPath,
            markedImagePath: item.markedPath,
          });
        },
      });
      await setStage('rendering_images', 'completed', 100, `Rendered ${renderedImgs.length * 2} PNGs`);
    }

    const ensureLocalNarrations = async (forceRegenerate: boolean) => {
      const providerLabel = resolvedTtsProvider === 'deepgram' ? 'Deepgram Flux/Aura-2' : 'Gemini';
      await setStage('generating_audio', 'in_progress', 0, `Starting ${providerLabel} narration...`);
      const audioOut = await generateAllNarrations({
        outputDir: dirs.audio,
        questions: currentQuestions,
        language: project.language,
        voiceGender: settings.voiceGender,
        voiceSpeed: settings.voiceSpeed,
        ttsProvider: resolvedTtsProvider,
        deepgramApiKey: userKeys.deepgram,
        geminiApiKey: userKeys.gemini,
        forceRegenerate,
        onRateLimitWait: async (qNum, delayMs) => {
          const doneCount = currentQuestions.filter((x) => Boolean(x.audio_path)).length;
          const pct = Math.round((doneCount / currentQuestions.length) * 100);
          await setStage(
            'generating_audio',
            'in_progress',
            pct,
            `Rate limit pause (${Math.ceil(delayMs / 1000)}s) before Q${String(qNum).padStart(2, '0')}...`,
          );
        },
        onNetworkState: setNetworkPaused,
        onItemDone: async (done, total, qNum, item) => {
          const q = currentQuestions.find((x) => x.question_number === item.questionNumber);
          if (q) {
            q.audio_path = item.audioPath;
            q.audio_duration_sec = item.durationSec.toFixed(2);
          }
          await updateQuestionAssetPaths(projectId, item.questionNumber, {
            audioPath: item.audioPath,
            audioDurationSec: item.durationSec.toFixed(2),
          });
          const pct = Math.round((done / total) * 100);
          await setStage(
            'generating_audio',
            'in_progress',
            pct,
            `Narrated Q${String(qNum).padStart(2, '0')} (${done}/${total})`,
          );
        },
      });

      await updateProjectRecord(projectId, userId, { combinedAudioPath: audioOut.combinedAudioPath });
      await setStage('generating_audio', 'completed', 100, `Generated ${audioOut.items.length} audio tracks`);
    };

    // 5: Generate Narration (explicit audio_only always runs; full/resume skips if skipNarration or JSON2Video Azure voice)
    if (mode === 'audio_only') {
      await ensureLocalNarrations(true);
    } else if (
      skipNarration &&
      (mode === 'full' || mode === 'resume_from_images' || mode === 'resume_from_audio')
    ) {
      await setStage(
        'generating_audio',
        'completed',
        100,
        'Skipped narration step (silent slides + timer/BGM)',
      );
    } else if (
      !useJson2Video &&
      (mode === 'full' || mode === 'resume_from_images' || mode === 'resume_from_audio')
    ) {
      await ensureLocalNarrations(Boolean(options.forceRegenerateAudio));
    } else if (useJson2Video && (mode === 'full' || mode === 'resume_from_images' || mode === 'resume_from_audio')) {
      await setStage(
        'generating_audio',
        'completed',
        100,
        'Using JSON2Video cloud Azure Hindi voiceover',
      );
    }

    // 6-8: Countdown frames + Video Composition (JSON2Video -> Shotstack fallback, Shotstack, or FFmpeg) + Final verification
    if (mode === 'full' || mode === 'video_only' || mode === 'resume_from_images' || mode === 'resume_from_audio') {
      const outputVideoPath = path.join(dirs.video, 'quiz_video.mp4');
      let verified: { durationSec: number; width: number; height: number } | undefined;

      const customBgmCandidate = path.join(dirs.audio, 'custom_bgm.mp3');
      const customBgmWavCandidate = path.join(dirs.audio, 'custom_bgm.wav');
      const customBgmPath = fs.existsSync(customBgmCandidate)
        ? customBgmCandidate
        : fs.existsSync(customBgmWavCandidate)
          ? customBgmWavCandidate
          : null;

      const buildLocalVideoQuestions = async () => {
        if (!skipNarration) {
          const missingAudio = currentQuestions.some((q) => !q.audio_path || !fs.existsSync(q.audio_path));
          if (missingAudio) {
            await ensureLocalNarrations(false);
          }
        }
        for (const q of currentQuestions) {
          if (
            !q.unmarked_image_path ||
            !fs.existsSync(q.unmarked_image_path) ||
            !q.marked_image_path ||
            !fs.existsSync(q.marked_image_path)
          ) {
            throw new Error(`Missing rendered PNGs for Q${q.question_number}. Render images first.`);
          }
          if (!skipNarration && (!q.audio_path || !fs.existsSync(q.audio_path))) {
            throw new Error(`Missing narration audio for Q${q.question_number}. Generate narration first.`);
          }
        }
        return Promise.all(
          currentQuestions.map(async (q) => ({
            data: q,
            unmarkedPath: q.unmarked_image_path!,
            markedPath: q.marked_image_path!,
            audioPath: skipNarration ? null : q.audio_path!,
            audioDurationSec: skipNarration
              ? 0
              : q.audio_duration_sec
                ? parseFloat(q.audio_duration_sec)
                : await probeAudioDuration(q.audio_path!),
          })),
        );
      };

      if (useJson2Video) {
        try {
          verified = await renderQuizWithJson2Video({
            outputVideoPath,
            workDir: dirs.work,
            customBgmPath,
            htmlCode: tpl.htmlCode,
            cssCode: tpl.cssCode,
            questions: currentQuestions,
            pageTitle: settings.pageTitle || 'Current Affairs Quiz',
            quizDate: project.quizDate,
            quizCategory: project.category,
            aspectRatio: project.aspectRatio as AspectRatio,
            settings,
            apiKey: userKeys.json2video,
            language: project.language,
            onProgress: async (stage, pct, msg) => {
              await setStage(stage, 'in_progress', pct, msg);
            },
            onNetworkState: setNetworkPaused,
          });
        } catch (j2vErr: unknown) {
          const j2vMsg = formatGeminiError(j2vErr);
          const hasShotstackKey = Boolean(userKeys.shotstack);
          if (!hasShotstackKey) {
            throw new Error(
              `${j2vMsg} — Fallback available: add or update SHOTSTACK_API_KEY in AI Studio Settings > Secrets or API Keys for automatic Shotstack rendering, or switch to Built-in FFmpeg.`,
            );
          }

          console.warn(
            `JSON2Video failed for job #${jobId} (${j2vMsg}); switching automatically to Shotstack fallback...`,
          );
          await setStage(
            'combining_video',
            'in_progress',
            5,
            'JSON2Video unavailable — switching to Shotstack fallback...',
          );
          const videoQuestions = await buildLocalVideoQuestions();
          verified = await renderQuizWithShotstack({
            workDir: path.join(dirs.work, 'shotstack_fallback'),
            outputVideoPath,
            questions: videoQuestions,
            aspectRatio: project.aspectRatio as AspectRatio,
            settings,
            apiKey: userKeys.shotstack,
            customBgmPath,
            onProgress: async (stage, pct, msg) => {
              await setStage(stage, 'in_progress', pct, msg);
            },
            onNetworkState: setNetworkPaused,
          });
        }
      } else if (useShotstackDirect) {
        const videoQuestions = await buildLocalVideoQuestions();
        verified = await renderQuizWithShotstack({
          workDir: path.join(dirs.work, 'shotstack'),
          outputVideoPath,
          questions: videoQuestions,
          aspectRatio: project.aspectRatio as AspectRatio,
          settings,
          apiKey: userKeys.shotstack,
          customBgmPath,
          onProgress: async (stage, pct, msg) => {
            await setStage(stage, 'in_progress', pct, msg);
          },
          onNetworkState: setNetworkPaused,
        });
      } else {
        const videoQuestions = await buildLocalVideoQuestions();
        verified = await renderQuizVideo({
          workDir: dirs.work,
          outputVideoPath,
          questions: videoQuestions,
          aspectRatio: project.aspectRatio as AspectRatio,
          settings,
          customBgmPath,
          onProgress: async (stage, pct, msg) => {
            await setStage(stage, 'in_progress', pct, msg);
          },
        });
      }

      await setStage('creating_countdown', 'completed', 100);
      await setStage('combining_video', 'completed', 100);
      await setStage(
        'final_export',
        'completed',
        100,
        `Verified MP4 (${verified.width}×${verified.height}, ${verified.durationSec.toFixed(1)}s)`,
      );

      await updateProjectRecord(projectId, userId, {
        status: 'completed',
        videoPath: outputVideoPath,
      });

      // Prune temporary chunk/segment/frame intermediates once final MP4 is exported
      if (fs.existsSync(dirs.work)) {
        fs.rmSync(dirs.work, { recursive: true, force: true });
      }
    } else {
      await updateProjectRecord(projectId, userId, { status: 'draft' });
    }

    await updateJobRecord(jobId, {
      status: 'completed',
      progressPercent: 100,
      stagesJson: stages.map((s) => ({ ...s, status: 'completed', progress: 100 })),
      finishedAt: new Date(),
    });
  } catch (error: unknown) {
    const msg = formatGeminiError(error);
    if (isRateLimitError(msg)) {
      console.warn(`Job ${jobId} paused due to rate limit: ${msg}`);
    } else {
      console.error(`Job ${jobId} failed: ${msg}`);
    }
    const failedIdx = stages.findIndex((s) => s.status === 'in_progress' || s.status === 'paused');
    if (failedIdx !== -1) {
      stages[failedIdx].status = 'failed';
      stages[failedIdx].detail = msg;
    }
    await updateJobRecord(jobId, {
      status: 'failed',
      errorMessage: msg,
      stagesJson: stages,
      finishedAt: new Date(),
    });
    await updateProjectRecord(projectId, userId, { status: 'failed' });
  } finally {
    activeInMemoryJobIds.delete(jobId);
    jobEtaMap.delete(jobId);
  }
}
