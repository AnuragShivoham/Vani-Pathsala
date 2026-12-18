import { relations } from 'drizzle-orm';
import { boolean, integer, jsonb, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export interface VideoSettings {
  countdownDuration: number;
  timerPosition: 'top-right' | 'bottom-center' | 'above-options';
  timerSize: 'sm' | 'md' | 'lg';
  timerColor: string;
  timerBgColor: string;
  timerStyle: 'circular' | 'linear';
  revealDuration: number;
  voiceGender: 'female' | 'male';
  voiceSpeed: number;
  audioMode: 'voice_only' | 'voice_with_bgm';
  bgMusicVolume: number;
  showEndingScreen: boolean;
  channelName: string;
  pageTitle: string;
  videoEngine?: 'json2video' | 'shotstack' | 'ffmpeg';
  ttsProvider?: 'deepgram' | 'gemini';
  skipNarration?: boolean;
}

export interface JobStageInfo {
  key: string;
  label: string;
  status: 'pending' | 'in_progress' | 'paused' | 'completed' | 'failed';
  progress: number;
  detail?: string;
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const templates = pgTable('templates', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  htmlCode: text('html_code').notNull(),
  cssCode: text('css_code').notNull(),
  isDefault: boolean('is_default').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const projects = pgTable('projects', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  prompt: text('prompt').notNull(),
  quizDate: text('quiz_date').notNull(),
  language: text('language').notNull(),
  category: text('category').notNull(),
  questionCount: integer('question_count').notNull(),
  aspectRatio: text('aspect_ratio').notNull().default('9:16'),
  templateId: integer('template_id'),
  settingsJson: jsonb('settings_json').$type<VideoSettings>().notNull(),
  status: text('status').notNull().default('draft'),
  videoPath: text('video_path'),
  combinedAudioPath: text('combined_audio_path'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const questions = pgTable('questions', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  questionNumber: integer('question_number').notNull(),
  question: text('question').notNull(),
  optionA: text('option_a').notNull(),
  optionB: text('option_b').notNull(),
  optionC: text('option_c').notNull(),
  optionD: text('option_d').notNull(),
  correctAnswer: text('correct_answer').notNull(),
  explanation: text('explanation').notNull(),
  category: text('category').notNull(),
  sourceUrl: text('source_url').notNull(),
  publishedDate: text('published_date').notNull(),
  verificationStatus: text('verification_status').notNull().default('verified'),
  verificationNote: text('verification_note'),
  unmarkedImagePath: text('unmarked_image_path'),
  markedImagePath: text('marked_image_path'),
  audioPath: text('audio_path'),
  audioDurationSec: text('audio_duration_sec'),
});

export const jobs = pgTable('jobs', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  status: text('status').notNull().default('queued'),
  currentStage: text('current_stage').notNull().default('researching'),
  progressPercent: integer('progress_percent').notNull().default(0),
  stagesJson: jsonb('stages_json').$type<JobStageInfo[]>().notNull(),
  errorMessage: text('error_message'),
  startedAt: timestamp('started_at').defaultNow().notNull(),
  finishedAt: timestamp('finished_at'),
});

export const userApiKeys = pgTable('user_api_keys', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  configJson: jsonb('config_json')
    .$type<Record<string, { mode: 'default' | 'custom'; encryptedKey?: string; hint?: string }>>()
    .notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  templates: many(templates),
  projects: many(projects),
  jobs: many(jobs),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  owner: one(users, {
    fields: [projects.userId],
    references: [users.id],
  }),
  questions: many(questions),
  jobs: many(jobs),
}));

export const questionsRelations = relations(questions, ({ one }) => ({
  project: one(projects, {
    fields: [questions.projectId],
    references: [projects.id],
  }),
}));

export const jobsRelations = relations(jobs, ({ one }) => ({
  project: one(projects, {
    fields: [jobs.projectId],
    references: [projects.id],
  }),
  user: one(users, {
    fields: [jobs.userId],
    references: [users.id],
  }),
}));
