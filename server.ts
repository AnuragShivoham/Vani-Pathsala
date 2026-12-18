import fs from 'fs';
import path from 'path';
import express from 'express';
import dotenv from 'dotenv';
import { ZipArchive } from 'archiver';
import PDFDocument from 'pdfkit';
import multer from 'multer';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  createProjectForUser,
  createTemplateForUser,
  deleteProjectForUser,
  deleteTemplateForUser,
  getJobByIdForUser,
  getOrCreateUser,
  getProjectDetailForUser,
  getTemplatesForUser,
  listProjectsForUser,
  replaceQuestionsForProject,
  updateProjectRecord,
  updateQuestionAssetPaths,
  updateTemplateForUser,
} from './src/db/queries.ts';
import { DEFAULT_TEMPLATE_CSS, DEFAULT_TEMPLATE_HTML } from './src/shared/defaultTemplate.ts';
import {
  formatQuizCsv,
  parseManualMcqInput,
  parseNaturalLanguagePrompt,
  validateAndNormalizeQuestions,
} from './src/shared/quizValidation.ts';
import { validateTemplatePlaceholders } from './src/shared/templateEngine.ts';
import { DEFAULT_VIDEO_SETTINGS, type AspectRatio, type QuizQuestionData, type VideoSettingsData } from './src/shared/types.ts';
import { researchAndGenerateQuiz } from './src/server/quizGenerator.ts';
import {
  getEstimatedRemainingSec,
  getProjectDirs,
  inferResumePipeline,
  isJobActiveInMemory,
  recoverInterruptedJobsOnStartup,
  resumeInterruptedJobInPlace,
  startProjectPipelineJob,
  type PipelineMode,
  type PipelineOptions,
} from './src/server/jobManager.ts';
import { formatGeminiError, isRateLimitError } from './src/server/geminiErrorUtils.ts';
import { probeAudioDuration } from './src/server/ttsEngine.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import {
  API_KEY_PROVIDERS,
  getUserApiKeyStatuses,
  resolveEffectiveApiKeysForUser,
  updateUserApiKeys,
  type ResolvedApiKeys,
} from './src/server/apiKeyStore.ts';
import type { ApiKeyMode, ApiKeyProvider } from './src/shared/types.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.use(express.json({ limit: '10mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

function serializeProject(p: typeof import('./src/db/schema.ts').projects.$inferSelect) {
  return {
    id: p.id,
    title: p.title,
    prompt: p.prompt,
    quizDate: p.quizDate,
    language: p.language,
    category: p.category,
    questionCount: p.questionCount,
    aspectRatio: p.aspectRatio as AspectRatio,
    templateId: p.templateId,
    settings: p.settingsJson as VideoSettingsData,
    status: p.status as 'draft' | 'running' | 'completed' | 'failed',
    videoPath: p.videoPath,
    combinedAudioPath: p.combinedAudioPath,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

function serializeQuestion(q: typeof import('./src/db/schema.ts').questions.$inferSelect): QuizQuestionData {
  return {
    id: q.id,
    question_number: q.questionNumber,
    question: q.question,
    options: {
      A: q.optionA,
      B: q.optionB,
      C: q.optionC,
      D: q.optionD,
    },
    correct_answer: q.correctAnswer as 'A' | 'B' | 'C' | 'D',
    explanation: q.explanation,
    category: q.category,
    source_url: q.sourceUrl,
    published_date: q.publishedDate,
    verification_status: q.verificationStatus as 'verified' | 'uncertain' | 'edited',
    verification_note: q.verificationNote ?? undefined,
    unmarked_image_path: q.unmarkedImagePath ? path.basename(q.unmarkedImagePath) : null,
    marked_image_path: q.markedImagePath ? path.basename(q.markedImagePath) : null,
    audio_path: q.audioPath ? path.basename(q.audioPath) : null,
    audio_duration_sec: q.audioDurationSec,
  };
}

async function resolveDbUser(req: AuthRequest) {
  const uid = req.user!.uid;
  const email = req.user!.email ?? `${uid}@user.local`;
  const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
  return getOrCreateUser(uid, email, name);
}

// Public non-DB health, engine status, & default template endpoint
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

function resolveDefaultVideoEngine(keys?: {
  json2video?: string;
  shotstack?: string;
}) {
  if (keys ? keys.json2video : process.env.JSON2VIDEO_API_KEY?.trim()) return 'json2video' as const;
  if (keys ? keys.shotstack : process.env.SHOTSTACK_API_KEY?.trim()) return 'shotstack' as const;
  return 'ffmpeg' as const;
}

app.get('/api/video-engine/status', async (req, res) => {
  let effectiveKeys: ResolvedApiKeys = {
    gemini: process.env.GEMINI_API_KEY?.trim() || undefined,
    deepgram: process.env.DEEPGRAM_API_KEY?.trim() || undefined,
    json2video: process.env.JSON2VIDEO_API_KEY?.trim() || undefined,
    shotstack: process.env.SHOTSTACK_API_KEY?.trim() || undefined,
  };

  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) {
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        const user = await getOrCreateUser(
          decoded.uid,
          decoded.email ?? `${decoded.uid}@user.local`,
          typeof decoded.name === 'string' ? decoded.name : undefined,
        );
        effectiveKeys = await resolveEffectiveApiKeysForUser(user.id);
      } catch {
        // Fall back to default server status for unauthenticated/expired header
      }
    }
  }

  res.json({
    json2videoConfigured: Boolean(effectiveKeys.json2video),
    shotstackConfigured: Boolean(effectiveKeys.shotstack),
    deepgramConfigured: Boolean(effectiveKeys.deepgram),
    geminiConfigured: Boolean(effectiveKeys.gemini),
    ffmpegAvailable: true,
  });
});

app.get('/api/account/api-keys', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const providers = await getUserApiKeyStatuses(user.id);
    res.json({ providers });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to load API key settings.',
    });
  }
});

app.put('/api/account/api-keys', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const body = req.body as {
      updates?: Partial<
        Record<ApiKeyProvider, { mode?: ApiKeyMode; apiKey?: string; clear?: boolean }>
      >;
    };
    const rawUpdates = body?.updates;
    if (!rawUpdates || typeof rawUpdates !== 'object' || Array.isArray(rawUpdates)) {
      res.status(400).json({ error: 'Invalid API key settings payload.' });
      return;
    }

    const sanitized: Partial<
      Record<ApiKeyProvider, { mode?: ApiKeyMode; apiKey?: string; clear?: boolean }>
    > = {};

    for (const provider of API_KEY_PROVIDERS) {
      const item = rawUpdates[provider];
      if (!item || typeof item !== 'object') continue;
      if (item.mode !== undefined && item.mode !== 'default' && item.mode !== 'custom') {
        res.status(400).json({ error: `Invalid mode for ${provider}.` });
        return;
      }
      if (item.apiKey !== undefined && typeof item.apiKey !== 'string') {
        res.status(400).json({ error: `Invalid API key value for ${provider}.` });
        return;
      }
      sanitized[provider] = {
        mode: item.mode,
        apiKey: typeof item.apiKey === 'string' ? item.apiKey.slice(0, 512) : undefined,
        clear: Boolean(item.clear),
      };
    }

    const providers = await updateUserApiKeys(user.id, sanitized);
    res.json({ providers });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to save API key settings.',
    });
  }
});

app.get('/api/default-template', (_req, res) => {
  res.json({
    htmlCode: DEFAULT_TEMPLATE_HTML,
    cssCode: DEFAULT_TEMPLATE_CSS,
  });
});

// Templates CRUD
app.get('/api/templates', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const list = await getTemplatesForUser(user.id);
    res.json({ templates: list });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to fetch templates.' });
  }
});

app.post('/api/templates', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const { name, htmlCode, cssCode, isDefault } = req.body as {
      name?: string;
      htmlCode?: string;
      cssCode?: string;
      isDefault?: boolean;
    };
    if (!name?.trim() || !htmlCode?.trim()) {
      res.status(400).json({ error: 'Template name and HTML code are required.' });
      return;
    }
    const validation = validateTemplatePlaceholders(htmlCode);
    if (!validation.valid) {
      res.status(400).json({
        error: `Missing required placeholders: ${validation.missing.join(', ')}`,
      });
      return;
    }
    const created = await createTemplateForUser(user.id, {
      name: name.trim(),
      htmlCode,
      cssCode: cssCode ?? '',
      isDefault: Boolean(isDefault),
    });
    res.json({ template: created });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save template.' });
  }
});

app.put('/api/templates/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid template ID.' });
      return;
    }
    const { name, htmlCode, cssCode, isDefault } = req.body as {
      name?: string;
      htmlCode?: string;
      cssCode?: string;
      isDefault?: boolean;
    };
    if (htmlCode !== undefined) {
      const validation = validateTemplatePlaceholders(htmlCode);
      if (!validation.valid) {
        res.status(400).json({
          error: `Missing required placeholders: ${validation.missing.join(', ')}`,
        });
        return;
      }
    }
    const updated = await updateTemplateForUser(id, user.id, { name, htmlCode, cssCode, isDefault });
    if (!updated) {
      res.status(404).json({ error: 'Template not found.' });
      return;
    }
    res.json({ template: updated });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update template.' });
  }
});

app.delete('/api/templates/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid template ID.' });
      return;
    }
    await deleteTemplateForUser(id, user.id);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete template.' });
  }
});

// Projects CRUD
app.get('/api/projects', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const list = await listProjectsForUser(user.id);
    res.json({ projects: list.map(serializeProject) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load projects.' });
  }
});

app.get('/api/projects/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid project ID.' });
      return;
    }
    const detail = await getProjectDetailForUser(id, user.id);
    if (!detail) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (
      detail.latestJob &&
      (detail.latestJob.status === 'running' ||
        detail.latestJob.status === 'paused' ||
        detail.latestJob.status === 'queued') &&
      !isJobActiveInMemory(detail.latestJob.id) &&
      Date.now() - detail.latestJob.startedAt.getTime() > 4000
    ) {
      void resumeInterruptedJobInPlace(detail.latestJob.id);
    }
    res.json({
      project: {
        ...serializeProject(detail.project),
        questions: detail.questions.map(serializeQuestion),
        latestJob: detail.latestJob
          ? {
              id: detail.latestJob.id,
              projectId: detail.latestJob.projectId,
              status: detail.latestJob.status,
              currentStage: detail.latestJob.currentStage,
              progressPercent: detail.latestJob.progressPercent,
              stages: detail.latestJob.stagesJson,
              errorMessage: detail.latestJob.errorMessage,
              startedAt: detail.latestJob.startedAt.toISOString(),
              finishedAt: detail.latestJob.finishedAt ? detail.latestJob.finishedAt.toISOString() : null,
              estimatedRemainingSec: getEstimatedRemainingSec(detail.latestJob),
            }
          : null,
      },
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load project.' });
  }
});

// One-click full automated pipeline: Research -> 20 MCQs -> Verify -> 40 PNGs -> 20 Hindi TTS -> MP4
app.post('/api/projects/generate-full', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const body = req.body as {
      prompt?: string;
      quizDate?: string;
      language?: string;
      category?: string;
      questionCount?: number;
      aspectRatio?: AspectRatio;
      templateId?: number | null;
      settings?: Partial<VideoSettingsData>;
    };

    const prompt = (body.prompt ?? '').trim() || "Make today's top 20 current affairs questions video in Hindi.";
    const parsed = parseNaturalLanguagePrompt(prompt, {
      quizDate: body.quizDate,
      language: body.language,
      category: body.category,
      questionCount: body.questionCount,
      aspectRatio: body.aspectRatio,
    });

    const userKeys = await resolveEffectiveApiKeysForUser(user.id);
    const settings: VideoSettingsData = {
      ...DEFAULT_VIDEO_SETTINGS,
      ...(body.settings ?? {}),
      countdownDuration: body.settings?.countdownDuration ?? parsed.countdownDuration,
      pageTitle: body.settings?.pageTitle || parsed.pageTitle,
      videoEngine:
        body.settings?.videoEngine ?? resolveDefaultVideoEngine(userKeys),
    };

    const title = `${parsed.category} · ${parsed.quizDate} (${parsed.questionCount}Q)`;
    const project = await createProjectForUser({
      userId: user.id,
      title,
      prompt,
      quizDate: parsed.quizDate,
      language: parsed.language,
      category: parsed.category,
      questionCount: parsed.questionCount,
      aspectRatio: parsed.aspectRatio,
      templateId: body.templateId ?? null,
      settings,
      status: 'running',
    });

    const job = await startProjectPipelineJob(project.id, user.id, 'full');
    res.json({
      project: serializeProject(project),
      job: {
        id: job.id,
        projectId: job.projectId,
        status: job.status,
        currentStage: job.currentStage,
        progressPercent: job.progressPercent,
        stages: job.stagesJson,
        startedAt: job.startedAt.toISOString(),
      },
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to start generation.' });
  }
});

// Research & generate MCQs only (for review before rendering)
app.post('/api/projects/generate-questions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const body = req.body as {
      prompt?: string;
      quizDate?: string;
      language?: string;
      category?: string;
      questionCount?: number;
      aspectRatio?: AspectRatio;
      templateId?: number | null;
      settings?: Partial<VideoSettingsData>;
    };

    const prompt = (body.prompt ?? '').trim() || "Make today's top 20 current affairs questions video in Hindi.";
    const parsed = parseNaturalLanguagePrompt(prompt, {
      quizDate: body.quizDate,
      language: body.language,
      category: body.category,
      questionCount: body.questionCount,
      aspectRatio: body.aspectRatio,
    });

    const userKeys = await resolveEffectiveApiKeysForUser(user.id);
    const settings: VideoSettingsData = {
      ...DEFAULT_VIDEO_SETTINGS,
      ...(body.settings ?? {}),
      countdownDuration: body.settings?.countdownDuration ?? parsed.countdownDuration,
      pageTitle: body.settings?.pageTitle || parsed.pageTitle,
      videoEngine:
        body.settings?.videoEngine ?? resolveDefaultVideoEngine(userKeys),
    };

    const research = await researchAndGenerateQuiz({
      prompt,
      quizDate: parsed.quizDate,
      language: parsed.language,
      category: parsed.category,
      questionCount: parsed.questionCount,
      apiKey: userKeys.gemini,
    });

    const title = `${parsed.category} · ${parsed.quizDate} (${research.questions.length}Q)`;
    const project = await createProjectForUser({
      userId: user.id,
      title,
      prompt,
      quizDate: parsed.quizDate,
      language: parsed.language,
      category: parsed.category,
      questionCount: research.questions.length,
      aspectRatio: parsed.aspectRatio,
      templateId: body.templateId ?? null,
      settings,
      status: 'draft',
    });

    const savedQs = await replaceQuestionsForProject(project.id, research.questions);
    res.json({
      project: {
        ...serializeProject(project),
        questions: savedQs.map(serializeQuestion),
      },
    });
  } catch (error) {
    const status = isRateLimitError(error) ? 429 : 500;
    res.status(status).json({ error: formatGeminiError(error) });
  }
});

// Create project directly from manually entered questions or MCQ code (no AI research/generation)
app.post('/api/projects/create-manual', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const body = req.body as {
      title?: string;
      quizDate?: string;
      language?: string;
      category?: string;
      aspectRatio?: AspectRatio;
      templateId?: number | null;
      settings?: Partial<VideoSettingsData>;
      questions?: unknown[];
      mcqCode?: string;
      autoRender?: boolean;
    };

    const quizDate = body.quizDate?.trim() || new Date().toISOString().slice(0, 10);
    const language = body.language?.trim() || 'Hindi';
    const category = body.category?.trim() || 'Current Affairs';
    const aspectRatio: AspectRatio = body.aspectRatio ?? '9:16';

    let normalized: QuizQuestionData[] = [];
    if (Array.isArray(body.questions) && body.questions.length > 0) {
      normalized = validateAndNormalizeQuestions(body.questions, 50, {
        isManual: true,
        defaultCategory: category,
        defaultQuizDate: quizDate,
      });
    } else if (typeof body.mcqCode === 'string' && body.mcqCode.trim()) {
      const parsedCode = parseManualMcqInput(body.mcqCode, { category, quizDate });
      if (parsedCode.errors.length > 0) {
        res.status(400).json({ error: parsedCode.errors[0] });
        return;
      }
      normalized = parsedCode.questions;
    }

    if (normalized.length === 0) {
      res.status(400).json({
        error: 'Please enter at least one valid MCQ with Question, Options A–D, and Correct Answer.',
      });
      return;
    }

    const settings: VideoSettingsData = {
      ...DEFAULT_VIDEO_SETTINGS,
      ...(body.settings ?? {}),
      pageTitle: body.settings?.pageTitle || (language === 'English' ? `${category} Quiz` : 'Current Affairs Quiz'),
      videoEngine:
        body.settings?.videoEngine ?? resolveDefaultVideoEngine(),
    };

    const title = body.title?.trim() || `${category} · ${quizDate} (${normalized.length}Q Manual)`;
    const project = await createProjectForUser({
      userId: user.id,
      title,
      prompt: `Manual MCQ submission (${normalized.length} questions)`,
      quizDate,
      language,
      category,
      questionCount: normalized.length,
      aspectRatio,
      templateId: body.templateId ?? null,
      settings,
      status: body.autoRender ? 'running' : 'draft',
    });

    const savedQs = await replaceQuestionsForProject(project.id, normalized);

    if (body.autoRender) {
      const job = await startProjectPipelineJob(project.id, user.id, 'resume_from_images', {
        forceRegenerateAudio: false,
        skipExistingImages: false,
      });
      res.json({
        project: {
          ...serializeProject(project),
          questions: savedQs.map(serializeQuestion),
        },
        job: {
          id: job.id,
          projectId: job.projectId,
          status: job.status,
          currentStage: job.currentStage,
          progressPercent: job.progressPercent,
          stages: job.stagesJson,
          startedAt: job.startedAt.toISOString(),
        },
      });
      return;
    }

    res.json({
      project: {
        ...serializeProject(project),
        questions: savedQs.map(serializeQuestion),
      },
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create manual project.' });
  }
});

app.put('/api/projects/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid project ID.' });
      return;
    }
    const { title, quizDate, language, category, aspectRatio, templateId, settings } = req.body as {
      title?: string;
      quizDate?: string;
      language?: string;
      category?: string;
      aspectRatio?: AspectRatio;
      templateId?: number | null;
      settings?: VideoSettingsData;
    };
    const updated = await updateProjectRecord(id, user.id, {
      ...(title !== undefined ? { title } : {}),
      ...(quizDate !== undefined ? { quizDate } : {}),
      ...(language !== undefined ? { language } : {}),
      ...(category !== undefined ? { category } : {}),
      ...(aspectRatio !== undefined ? { aspectRatio } : {}),
      ...(templateId !== undefined ? { templateId } : {}),
      ...(settings !== undefined ? { settingsJson: settings } : {}),
    });
    if (!updated) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    res.json({ project: serializeProject(updated) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update project.' });
  }
});

app.delete('/api/projects/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid project ID.' });
      return;
    }
    await deleteProjectForUser(id, user.id);
    const dirs = getProjectDirs(id);
    if (fs.existsSync(dirs.base)) {
      fs.rmSync(dirs.base, { recursive: true, force: true });
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete project.' });
  }
});

app.put('/api/projects/:id/questions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid project ID.' });
      return;
    }
    const existing = await getProjectDetailForUser(id, user.id);
    if (!existing) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const rawQuestions = (req.body as { questions?: unknown[] }).questions ?? [];
    const normalized = validateAndNormalizeQuestions(rawQuestions, 50, {
      isManual: true,
      defaultCategory: existing.project.category,
      defaultQuizDate: existing.project.quizDate,
    });
    if (normalized.length === 0) {
      res.status(400).json({ error: 'At least one valid MCQ question is required.' });
      return;
    }
    // Preserve existing rendered asset paths only when text/options/answer are unchanged
    for (const q of normalized) {
      const prev = existing.questions.find((x) => x.questionNumber === q.question_number);
      if (prev) {
        const visualChanged =
          prev.question !== q.question ||
          prev.optionA !== q.options.A ||
          prev.optionB !== q.options.B ||
          prev.optionC !== q.options.C ||
          prev.optionD !== q.options.D ||
          prev.correctAnswer !== q.correct_answer;
        if (!visualChanged) {
          q.unmarked_image_path = prev.unmarkedImagePath;
          q.marked_image_path = prev.markedImagePath;
        }
        if (prev.question === q.question) {
          q.audio_path = prev.audioPath;
          q.audio_duration_sec = prev.audioDurationSec;
        }
      }
    }
    const saved = await replaceQuestionsForProject(id, normalized);
    await updateProjectRecord(id, user.id, { questionCount: saved.length });
    res.json({ questions: saved.map(serializeQuestion) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save questions.' });
  }
});

// Trigger rendering jobs
app.post('/api/projects/:id/render-images', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const job = await startProjectPipelineJob(id, user.id, 'images_only');
    res.json({ jobId: job.id });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to start image rendering.' });
  }
});

app.post('/api/projects/:id/render-audio', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const job = await startProjectPipelineJob(id, user.id, 'audio_only');
    res.json({ jobId: job.id });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to start audio generation.' });
  }
});

app.post('/api/projects/:id/render-video', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const job = await startProjectPipelineJob(id, user.id, 'video_only');
    res.json({ jobId: job.id });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to start video rendering.' });
  }
});

app.post('/api/projects/:id/questions/:qNum/upload-audio', requireAuth, upload.single('audio'), async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const qNum = parseInt(req.params.qNum, 10);
    const detail = await getProjectDetailForUser(id, user.id);
    if (!detail) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Audio file is required.' });
      return;
    }
    const dirs = getProjectDirs(id);
    fs.mkdirSync(dirs.audio, { recursive: true });
    const ext = path.extname(req.file.originalname || '.wav') || '.wav';
    const destPath = path.join(dirs.audio, `custom_Q${String(qNum).padStart(2, '0')}${ext}`);
    fs.writeFileSync(destPath, req.file.buffer);
    const durationSec = await probeAudioDuration(destPath);
    await updateQuestionAssetPaths(id, qNum, {
      audioPath: destPath,
      audioDurationSec: durationSec.toFixed(2),
    });
    res.json({ ok: true, filename: path.basename(destPath), durationSec });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to upload custom audio.' });
  }
});

app.post('/api/projects/:id/upload-bgm', requireAuth, upload.single('bgm'), async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const detail = await getProjectDetailForUser(id, user.id);
    if (!detail) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'BGM file is required.' });
      return;
    }
    const dirs = getProjectDirs(id);
    fs.mkdirSync(dirs.audio, { recursive: true });
    const ext = path.extname(req.file.originalname || '.mp3').toLowerCase() === '.wav' ? '.wav' : '.mp3';
    const destPath = path.join(dirs.audio, `custom_bgm${ext}`);
    fs.writeFileSync(destPath, req.file.buffer);
    res.json({ ok: true, filename: path.basename(destPath) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to upload BGM.' });
  }
});

// Job status & retry
app.get('/api/jobs/:jobId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const jobId = parseInt(req.params.jobId, 10);
    if (!Number.isFinite(jobId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }
    const job = await getJobByIdForUser(jobId, user.id);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    if (
      (job.status === 'running' || job.status === 'paused' || job.status === 'queued') &&
      !isJobActiveInMemory(job.id) &&
      Date.now() - job.startedAt.getTime() > 4000
    ) {
      void resumeInterruptedJobInPlace(job.id);
    }

    res.json({
      job: {
        id: job.id,
        projectId: job.projectId,
        status: job.status,
        currentStage: job.currentStage,
        progressPercent: job.progressPercent,
        stages: job.stagesJson,
        errorMessage: job.errorMessage,
        startedAt: job.startedAt.toISOString(),
        finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
        estimatedRemainingSec: getEstimatedRemainingSec(job),
      },
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to fetch job.' });
  }
});

app.post('/api/jobs/:jobId/retry', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const jobId = parseInt(req.params.jobId, 10);
    const prevJob = await getJobByIdForUser(jobId, user.id);
    if (!prevJob) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    if (
      (prevJob.status === 'running' || prevJob.status === 'paused') &&
      isJobActiveInMemory(prevJob.id)
    ) {
      res.json({ jobId: prevJob.id });
      return;
    }
    const detail = await getProjectDetailForUser(prevJob.projectId, user.id);
    if (!detail) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { mode, options } = inferResumePipeline(detail, prevJob.stagesJson);
    const newJob = await startProjectPipelineJob(prevJob.projectId, user.id, mode, options);
    res.json({ jobId: newJob.id });
  } catch (error) {
    res.status(500).json({ error: formatGeminiError(error) });
  }
});

// Secure Asset Streaming & Downloads
app.get('/api/projects/:id/assets/:type/:filename', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const detail = await getProjectDetailForUser(id, user.id);
    if (!detail) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const assetType = req.params.type;
    const safeFilename = path.basename(req.params.filename);
    const dirs = getProjectDirs(id);

    const dirMap: Record<string, string> = {
      images: dirs.images,
      audio: dirs.audio,
      video: dirs.video,
    };
    const baseDir = dirMap[assetType];
    if (!baseDir) {
      res.status(400).json({ error: 'Invalid asset type.' });
      return;
    }
    const fullPath = path.join(baseDir, safeFilename);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Asset not found.' });
      return;
    }
    res.sendFile(fullPath);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to serve asset.' });
  }
});

app.get('/api/projects/:id/download/video', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const detail = await getProjectDetailForUser(id, user.id);
    if (!detail || !detail.project.videoPath || !fs.existsSync(detail.project.videoPath)) {
      res.status(404).json({ error: 'Rendered MP4 video not found.' });
      return;
    }
    res.download(detail.project.videoPath, `quiz_${detail.project.quizDate}_${id}.mp4`);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to download MP4.' });
  }
});

app.get('/api/projects/:id/download/images-zip', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const detail = await getProjectDetailForUser(id, user.id);
    if (!detail) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const dirs = getProjectDirs(id);
    if (!fs.existsSync(dirs.images)) {
      res.status(404).json({ error: 'No rendered PNG images found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="quiz_images_${id}.zip"`);
    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.pipe(res);
    archive.directory(dirs.images, false);
    await archive.finalize();
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create ZIP archive.' });
  }
});

app.get('/api/projects/:id/download/combined-audio', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const detail = await getProjectDetailForUser(id, user.id);
    if (!detail || !detail.project.combinedAudioPath || !fs.existsSync(detail.project.combinedAudioPath)) {
      res.status(404).json({ error: 'Combined narration audio not found.' });
      return;
    }
    res.download(detail.project.combinedAudioPath, `quiz_narration_${id}.mp3`);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to download audio.' });
  }
});

app.get('/api/projects/:id/download/audio-zip', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const detail = await getProjectDetailForUser(id, user.id);
    if (!detail) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const dirs = getProjectDirs(id);
    if (!fs.existsSync(dirs.audio)) {
      res.status(404).json({ error: 'No narration audio files found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="quiz_audio_${id}.zip"`);
    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.pipe(res);
    const files = fs.readdirSync(dirs.audio).filter((f) => f.endsWith('.wav') || f.endsWith('.mp3'));
    for (const f of files) {
      archive.file(path.join(dirs.audio, f), { name: f });
    }
    await archive.finalize();
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to export audio ZIP.' });
  }
});

app.get('/api/projects/:id/download/json', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const detail = await getProjectDetailForUser(id, user.id);
    if (!detail) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const exportData = detail.questions.map((q) => ({
      question_number: q.questionNumber,
      question: q.question,
      options: {
        A: q.optionA,
        B: q.optionB,
        C: q.optionC,
        D: q.optionD,
      },
      correct_answer: q.correctAnswer,
      explanation: q.explanation,
      category: q.category,
      source_url: q.sourceUrl,
      published_date: q.publishedDate,
    }));
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="quiz_questions_${id}.json"`);
    res.send(JSON.stringify(exportData, null, 2));
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to export JSON.' });
  }
});

app.get('/api/projects/:id/download/csv', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const detail = await getProjectDetailForUser(id, user.id);
    if (!detail) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const csv = formatQuizCsv(detail.questions.map(serializeQuestion));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="quiz_answer_key_${id}.csv"`);
    res.send(`\uFEFF${csv}`);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to export CSV.' });
  }
});

app.get('/api/projects/:id/download/pdf', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await resolveDbUser(req);
    const id = parseInt(req.params.id, 10);
    const detail = await getProjectDetailForUser(id, user.id);
    if (!detail) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="quiz_answer_key_${id}.pdf"`);
    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    const devanagariFont = '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf';
    if (fs.existsSync(devanagariFont)) {
      doc.registerFont('NotoDevanagari', devanagariFont);
      doc.font('NotoDevanagari');
    }
    doc.pipe(res);

    doc.fontSize(18).text(detail.project.title, { align: 'left' });
    doc.moveDown(0.3);
    doc.fontSize(11).fillColor('#475569').text(
      `Date: ${detail.project.quizDate}  |  Category: ${detail.project.category}  |  Language: ${detail.project.language}`,
    );
    doc.moveDown(1);

    for (const q of detail.questions) {
      doc.fillColor('#0f172a').fontSize(12).text(`Q${q.questionNumber}. ${q.question}`);
      doc.fontSize(10).fillColor('#334155').text(`   A) ${q.optionA}   B) ${q.optionB}`);
      doc.text(`   C) ${q.optionC}   D) ${q.optionD}`);
      doc.fillColor('#15803d').text(`   Correct Answer: ${q.correctAnswer}`);
      doc.fillColor('#475569').text(`   Explanation: ${q.explanation}`);
      doc.fillColor('#1d4ed8').text(`   Source (${q.publishedDate}): ${q.sourceUrl}`);
      doc.moveDown(0.75);
    }

    doc.end();
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to export PDF.' });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AI Quiz Video Studio listening on http://0.0.0.0:${PORT}`);
    void recoverInterruptedJobsOnStartup();
  });
}

startServer();
