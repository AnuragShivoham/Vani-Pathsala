export type OptionKey = 'A' | 'B' | 'C' | 'D';
export type AspectRatio = '9:16' | '16:9' | '1:1';
export type VerificationStatus = 'verified' | 'uncertain' | 'edited';

export interface QuizQuestionData {
  id?: number;
  question_number: number;
  question: string;
  options: {
    A: string;
    B: string;
    C: string;
    D: string;
  };
  correct_answer: OptionKey;
  explanation: string;
  category: string;
  source_url: string;
  published_date: string;
  verification_status?: VerificationStatus;
  verification_note?: string;
  unmarked_image_path?: string | null;
  marked_image_path?: string | null;
  audio_path?: string | null;
  audio_duration_sec?: string | null;
}

export type VideoEngine = 'json2video' | 'shotstack' | 'ffmpeg';
export type TtsProvider = 'deepgram' | 'gemini';
export type ChunkTransition = 'fade' | 'slideleft' | 'wipeleft' | 'dissolve' | 'none';
export type ApiKeyProvider = 'gemini' | 'deepgram' | 'json2video' | 'shotstack';
export type ApiKeyMode = 'default' | 'custom';

export interface ApiKeyProviderStatus {
  provider: ApiKeyProvider;
  label: string;
  description: string;
  envVar: string;
  mode: ApiKeyMode;
  hasDefault: boolean;
  hasCustomKey: boolean;
  maskedHint: string | null;
  effectiveSource: 'custom' | 'default' | 'none';
}

export interface VideoSettingsData {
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
  videoEngine?: VideoEngine;
  ttsProvider?: TtsProvider;
  skipNarration?: boolean;
  transitionStyle?: ChunkTransition;
  transitionDuration?: number;
}

export interface TemplateData {
  id?: number;
  name: string;
  htmlCode: string;
  cssCode: string;
  isDefault: boolean;
  updatedAt?: string;
}

export interface JobStage {
  key: string;
  label: string;
  status: 'pending' | 'in_progress' | 'paused' | 'completed' | 'failed';
  progress: number;
  detail?: string;
}

export interface JobState {
  id: number;
  projectId: number;
  status: 'queued' | 'running' | 'paused' | 'completed' | 'failed';
  currentStage: string;
  progressPercent: number;
  stages: JobStage[];
  errorMessage?: string | null;
  startedAt: string;
  finishedAt?: string | null;
  estimatedRemainingSec?: number | null;
}

export interface ProjectSummary {
  id: number;
  title: string;
  prompt: string;
  quizDate: string;
  language: string;
  category: string;
  questionCount: number;
  aspectRatio: AspectRatio;
  templateId?: number | null;
  settings: VideoSettingsData;
  status: 'draft' | 'running' | 'completed' | 'failed';
  videoPath?: string | null;
  combinedAudioPath?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetail extends ProjectSummary {
  questions: QuizQuestionData[];
  latestJob?: JobState | null;
}

export const DEFAULT_VIDEO_SETTINGS: VideoSettingsData = {
  countdownDuration: 10,
  timerPosition: 'top-right',
  timerSize: 'md',
  timerColor: '#FFCC39',
  timerBgColor: '#0F2754',
  timerStyle: 'circular',
  revealDuration: 3,
  voiceGender: 'female',
  voiceSpeed: 1.0,
  audioMode: 'voice_with_bgm',
  bgMusicVolume: 0.18,
  showEndingScreen: true,
  channelName: 'Current Affairs Daily',
  pageTitle: 'Current Affairs Quiz',
  ttsProvider: 'deepgram',
  skipNarration: false,
  transitionStyle: 'fade',
  transitionDuration: 0.6,
};

export const ASPECT_RATIO_DIMENSIONS: Record<AspectRatio, { width: number; height: number; label: string }> = {
  '9:16': { width: 1080, height: 1920, label: '1080 × 1920 (9:16 Shorts / Reels)' },
  '16:9': { width: 1920, height: 1080, label: '1920 × 1080 (16:9 YouTube Landscape)' },
  '1:1': { width: 1080, height: 1080, label: '1080 × 1080 (1:1 Square)' },
};
