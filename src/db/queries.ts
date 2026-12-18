import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from './index.ts';
import {
  jobs,
  projects,
  questions,
  templates,
  users,
  type JobStageInfo,
  type VideoSettings,
} from './schema.ts';
import {
  DEFAULT_TEMPLATE_CSS,
  DEFAULT_TEMPLATE_HTML,
  DEFAULT_TEMPLATE_NAME,
} from '../shared/defaultTemplate.ts';
import type { AspectRatio, QuizQuestionData, VideoSettingsData } from '../shared/types.ts';

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  try {
    const result = await db
      .insert(users)
      .values({ uid, email, displayName: displayName ?? null })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, displayName: displayName ?? null },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Failed to synchronize user profile.', { cause: error });
  }
}

export async function getTemplatesForUser(userId: number) {
  try {
    let rows = await db
      .select()
      .from(templates)
      .where(eq(templates.userId, userId))
      .orderBy(desc(templates.isDefault), desc(templates.updatedAt));

    if (rows.length === 0) {
      const inserted = await db
        .insert(templates)
        .values({
          userId,
          name: DEFAULT_TEMPLATE_NAME,
          htmlCode: DEFAULT_TEMPLATE_HTML,
          cssCode: DEFAULT_TEMPLATE_CSS,
          isDefault: true,
        })
        .returning();
      rows = inserted;
    }
    return rows;
  } catch (error) {
    console.error('Database getTemplatesForUser failed:', error);
    throw new Error('Failed to load templates.', { cause: error });
  }
}

export async function getTemplateByIdForUser(templateId: number, userId: number) {
  try {
    const rows = await db
      .select()
      .from(templates)
      .where(and(eq(templates.id, templateId), eq(templates.userId, userId)));
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database getTemplateByIdForUser failed:', error);
    throw new Error('Failed to load template.', { cause: error });
  }
}

export async function createTemplateForUser(
  userId: number,
  input: { name: string; htmlCode: string; cssCode: string; isDefault?: boolean },
) {
  try {
    if (input.isDefault) {
      await db.update(templates).set({ isDefault: false }).where(eq(templates.userId, userId));
    }
    const inserted = await db
      .insert(templates)
      .values({
        userId,
        name: input.name,
        htmlCode: input.htmlCode,
        cssCode: input.cssCode,
        isDefault: Boolean(input.isDefault),
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database createTemplateForUser failed:', error);
    throw new Error('Failed to save template.', { cause: error });
  }
}

export async function updateTemplateForUser(
  templateId: number,
  userId: number,
  input: { name?: string; htmlCode?: string; cssCode?: string; isDefault?: boolean },
) {
  try {
    if (input.isDefault) {
      await db.update(templates).set({ isDefault: false }).where(eq(templates.userId, userId));
    }
    const updated = await db
      .update(templates)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.htmlCode !== undefined ? { htmlCode: input.htmlCode } : {}),
        ...(input.cssCode !== undefined ? { cssCode: input.cssCode } : {}),
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(templates.id, templateId), eq(templates.userId, userId)))
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    console.error('Database updateTemplateForUser failed:', error);
    throw new Error('Failed to update template.', { cause: error });
  }
}

export async function deleteTemplateForUser(templateId: number, userId: number) {
  try {
    await db
      .delete(templates)
      .where(and(eq(templates.id, templateId), eq(templates.userId, userId)));
  } catch (error) {
    console.error('Database deleteTemplateForUser failed:', error);
    throw new Error('Failed to delete template.', { cause: error });
  }
}

export async function listProjectsForUser(userId: number) {
  try {
    return await db
      .select()
      .from(projects)
      .where(eq(projects.userId, userId))
      .orderBy(desc(projects.createdAt));
  } catch (error) {
    console.error('Database listProjectsForUser failed:', error);
    throw new Error('Failed to load projects.', { cause: error });
  }
}

export async function createProjectForUser(input: {
  userId: number;
  title: string;
  prompt: string;
  quizDate: string;
  language: string;
  category: string;
  questionCount: number;
  aspectRatio: AspectRatio;
  templateId?: number | null;
  settings: VideoSettingsData;
  status?: string;
}) {
  try {
    const inserted = await db
      .insert(projects)
      .values({
        userId: input.userId,
        title: input.title,
        prompt: input.prompt,
        quizDate: input.quizDate,
        language: input.language,
        category: input.category,
        questionCount: input.questionCount,
        aspectRatio: input.aspectRatio,
        templateId: input.templateId ?? null,
        settingsJson: input.settings as VideoSettings,
        status: input.status ?? 'draft',
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database createProjectForUser failed:', error);
    throw new Error('Failed to create quiz project.', { cause: error });
  }
}

export async function getProjectDetailForUser(projectId: number, userId: number) {
  try {
    const projRows = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
    const project = projRows[0];
    if (!project) return null;

    const qRows = await db
      .select()
      .from(questions)
      .where(eq(questions.projectId, projectId))
      .orderBy(questions.questionNumber);

    const jobRows = await db
      .select()
      .from(jobs)
      .where(and(eq(jobs.projectId, projectId), eq(jobs.userId, userId)))
      .orderBy(desc(jobs.startedAt))
      .limit(1);

    return {
      project,
      questions: qRows,
      latestJob: jobRows[0] ?? null,
    };
  } catch (error) {
    console.error('Database getProjectDetailForUser failed:', error);
    throw new Error('Failed to load project details.', { cause: error });
  }
}

export async function updateProjectRecord(
  projectId: number,
  userId: number,
  patch: Partial<{
    title: string;
    quizDate: string;
    language: string;
    category: string;
    questionCount: number;
    aspectRatio: AspectRatio;
    templateId: number | null;
    settingsJson: VideoSettings;
    status: string;
    videoPath: string | null;
    combinedAudioPath: string | null;
  }>,
) {
  try {
    const updated = await db
      .update(projects)
      .set({
        ...patch,
        updatedAt: new Date(),
      })
      .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    console.error('Database updateProjectRecord failed:', error);
    throw new Error('Failed to update project.', { cause: error });
  }
}

export async function deleteProjectForUser(projectId: number, userId: number) {
  try {
    await db
      .delete(projects)
      .where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
  } catch (error) {
    console.error('Database deleteProjectForUser failed:', error);
    throw new Error('Failed to delete project.', { cause: error });
  }
}

export async function replaceQuestionsForProject(projectId: number, list: QuizQuestionData[]) {
  try {
    await db.delete(questions).where(eq(questions.projectId, projectId));
    if (list.length === 0) return [];

    const values = list.map((q, idx) => ({
      projectId,
      questionNumber: idx + 1,
      question: q.question,
      optionA: q.options.A,
      optionB: q.options.B,
      optionC: q.options.C,
      optionD: q.options.D,
      correctAnswer: q.correct_answer,
      explanation: q.explanation,
      category: q.category,
      sourceUrl: q.source_url,
      publishedDate: q.published_date,
      verificationStatus: q.verification_status ?? 'verified',
      verificationNote: q.verification_note ?? null,
      unmarkedImagePath: q.unmarked_image_path ?? null,
      markedImagePath: q.marked_image_path ?? null,
      audioPath: q.audio_path ?? null,
      audioDurationSec: q.audio_duration_sec ?? null,
    }));

    return await db.insert(questions).values(values).returning();
  } catch (error) {
    console.error('Database replaceQuestionsForProject failed:', error);
    throw new Error('Failed to save quiz questions.', { cause: error });
  }
}

export async function updateQuestionAssetPaths(
  projectId: number,
  questionNumber: number,
  patch: Partial<{
    unmarkedImagePath: string | null;
    markedImagePath: string | null;
    audioPath: string | null;
    audioDurationSec: string | null;
  }>,
) {
  try {
    await db
      .update(questions)
      .set(patch)
      .where(and(eq(questions.projectId, projectId), eq(questions.questionNumber, questionNumber)));
  } catch (error) {
    console.error('Database updateQuestionAssetPaths failed:', error);
    throw new Error('Failed to update question assets.', { cause: error });
  }
}

export async function createJobRecord(
  projectId: number,
  userId: number,
  stages: JobStageInfo[],
) {
  try {
    const inserted = await db
      .insert(jobs)
      .values({
        projectId,
        userId,
        status: 'running',
        currentStage: stages[0]?.key ?? 'researching',
        progressPercent: 0,
        stagesJson: stages,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database createJobRecord failed:', error);
    throw new Error('Failed to create background job.', { cause: error });
  }
}

export async function updateJobRecord(
  jobId: number,
  patch: Partial<{
    status: string;
    currentStage: string;
    progressPercent: number;
    stagesJson: JobStageInfo[];
    errorMessage: string | null;
    finishedAt: Date | null;
  }>,
) {
  try {
    const updated = await db
      .update(jobs)
      .set(patch)
      .where(eq(jobs.id, jobId))
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    console.error('Database updateJobRecord failed:', error);
    throw new Error('Failed to update job status.', { cause: error });
  }
}

export async function getJobByIdForUser(jobId: number, userId: number) {
  try {
    const rows = await db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, jobId), eq(jobs.userId, userId)));
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database getJobByIdForUser failed:', error);
    throw new Error('Failed to fetch job status.', { cause: error });
  }
}

export async function getInterruptedJobs() {
  try {
    return await db
      .select()
      .from(jobs)
      .where(inArray(jobs.status, ['running', 'queued', 'paused']))
      .orderBy(desc(jobs.id));
  } catch (error) {
    console.error('Database getInterruptedJobs failed:', error);
    return [];
  }
}
