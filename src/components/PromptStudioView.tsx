import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Code2,
  Film,
  KeyRound,
  ListPlus,
  Loader2,
  PauseCircle,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  WifiOff,
} from './Icons';
import {
  parseManualMcqInput,
  parseNaturalLanguagePrompt,
  validateAndNormalizeQuestions,
} from '../shared/quizValidation';
import type {
  AspectRatio,
  ChunkTransition,
  JobState,
  OptionKey,
  ProjectDetail,
  QuizQuestionData,
  TemplateData,
  TtsProvider,
  VideoEngine,
} from '../shared/types';

export interface StudioFormConfig {
  prompt: string;
  quizDate: string;
  language: string;
  questionCount: number;
  category: string;
  aspectRatio: AspectRatio;
  templateId: number | null;
  videoEngine: VideoEngine;
  ttsProvider: TtsProvider;
  skipNarration: boolean;
  transitionStyle: ChunkTransition;
}

export interface ManualProjectSubmitPayload {
  title?: string;
  questions?: QuizQuestionData[];
  mcqCode?: string;
  countdownDuration?: number;
  autoRender: boolean;
}

interface PromptStudioViewProps {
  config: StudioFormConfig;
  onChangeConfig: (next: StudioFormConfig) => void;
  templates: TemplateData[];
  activeProject: ProjectDetail | null;
  activeJob: JobState | null;
  json2videoConfigured: boolean;
  shotstackConfigured: boolean;
  deepgramConfigured: boolean;
  isSubmitting: boolean;
  isOnline?: boolean;
  errorMessage: string | null;
  isSignedIn: boolean;
  onSignIn: () => void;
  onGenerateFullVideo: () => void;
  onGenerateQuestionsOnly: () => void;
  onCreateManualProject: (payload: ManualProjectSubmitPayload) => Promise<void>;
  onRetryJob: (jobId: number) => void;
  onNavigateTab: (tab: 'questions' | 'templates' | 'media') => void;
  onOpenApiKeys?: () => void;
}

const QUICK_PROMPTS = [
  "Make today's top 20 current affairs questions video in Hindi.",
  'Make today’s top 5 current affairs questions video in Hindi.',
  'Create 10 Economy & Banking current affairs MCQs in Hindi with 8 second timer.',
  'Generate 15 Science & ISRO quiz questions in English 16:9 landscape.',
];

const SAMPLE_MCQ_TEXT = `Q1. भारत के किस राज्य में देश का पहला ग्रीन हाइड्रोजन हब स्थापित किया जा रहा है?
A) गुजरात
B) महाराष्ट्र
C) तमिलनाडु
D) ओडिशा
Answer: A
Explanation: भारत का पहला प्रमुख ग्रीन हाइड्रोजन हब गुजरात के कांडला में विकसित किया जा रहा है।

Q2. हाल ही में किस अंतरिक्ष एजेंसी ने चंद्रयान-4 मिशन के लिए लैंडिंग साइट का चयन किया?
A) NASA
B) ISRO
C) JAXA
D) ESA
Answer: B
Explanation: भारतीय अंतरिक्ष अनुसंधान संगठन (ISRO) ने चंद्रयान-4 के नमूना वापसी मिशन के लिए योजना तैयार की है।`;

const SAMPLE_MCQ_JSON = JSON.stringify(
  [
    {
      question: 'भारतीय रिजर्व बैंक (RBI) की स्थापना किस वर्ष हुई थी?',
      options: { A: '1935', B: '1947', C: '1950', D: '1969' },
      correct_answer: 'A',
      explanation: 'RBI की स्थापना 1 अप्रैल 1935 को RBI अधिनियम 1934 के तहत हुई थी।',
    },
    {
      question: 'Which organization publishes the Global Economic Prospects report?',
      options: { A: 'IMF', B: 'World Bank', C: 'WTO', D: 'UNDP' },
      correct_answer: 'B',
      explanation: 'The World Bank publishes the Global Economic Prospects report twice a year.',
    },
  ],
  null,
  2,
);

function createEmptyManualQuestion(
  num: number,
  category: string,
  quizDate: string,
): QuizQuestionData {
  return {
    question_number: num,
    question: '',
    options: { A: '', B: '', C: '', D: '' },
    correct_answer: 'A',
    explanation: '',
    category,
    source_url: 'https://pib.gov.in',
    published_date: quizDate,
    verification_status: 'edited',
  };
}

export function PromptStudioView({
  config,
  onChangeConfig,
  templates,
  activeProject,
  activeJob,
  json2videoConfigured,
  shotstackConfigured,
  deepgramConfigured,
  isSubmitting,
  isOnline = true,
  errorMessage,
  isSignedIn,
  onSignIn,
  onGenerateFullVideo,
  onGenerateQuestionsOnly,
  onCreateManualProject,
  onRetryJob,
  onNavigateTab,
  onOpenApiKeys,
}: PromptStudioViewProps) {
  const [studioMode, setStudioMode] = useState<'ai' | 'manual'>('ai');
  const [manualInputTab, setManualInputTab] = useState<'builder' | 'code'>('builder');
  const [manualTitle, setManualTitle] = useState('');
  const [manualCountdown, setManualCountdown] = useState(10);
  const [manualQuestions, setManualQuestions] = useState<QuizQuestionData[]>([
    createEmptyManualQuestion(1, config.category, config.quizDate),
  ]);
  const [manualActiveIdx, setManualActiveIdx] = useState(0);
  const [mcqCodeText, setMcqCodeText] = useState('');

  const detectedFromPrompt = useMemo(() => {
    if (!config.prompt.trim()) return null;
    return parseNaturalLanguagePrompt(config.prompt, {
      quizDate: config.quizDate,
      language: config.language,
      category: config.category,
      questionCount: config.questionCount,
      aspectRatio: config.aspectRatio,
    });
  }, [config]);

  const parsedMcqCode = useMemo(
    () =>
      parseManualMcqInput(mcqCodeText, {
        category: config.category,
        quizDate: config.quizDate,
      }),
    [mcqCodeText, config.category, config.quizDate],
  );

  const validBuilderQuestions = useMemo(
    () =>
      validateAndNormalizeQuestions(manualQuestions, 50, {
        isManual: true,
        defaultCategory: config.category,
        defaultQuizDate: config.quizDate,
      }),
    [manualQuestions, config.category, config.quizDate],
  );

  const manualReadyQuestions =
    manualInputTab === 'code' ? parsedMcqCode.questions : validBuilderQuestions;

  const activeManualQuestion = manualQuestions[manualActiveIdx] ?? manualQuestions[0];

  const updateManualField = (idx: number, patch: Partial<QuizQuestionData>) => {
    setManualQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  };

  const updateManualOption = (idx: number, key: OptionKey, value: string) => {
    setManualQuestions((prev) =>
      prev.map((q, i) => (i === idx ? { ...q, options: { ...q.options, [key]: value } } : q)),
    );
  };

  const handleAddManualQuestion = () => {
    const nextNum = manualQuestions.length + 1;
    setManualQuestions((prev) => [
      ...prev,
      createEmptyManualQuestion(nextNum, config.category, config.quizDate),
    ]);
    setManualActiveIdx(manualQuestions.length);
  };

  const handleDeleteManualQuestion = (idx: number) => {
    if (manualQuestions.length <= 1) return;
    const next = manualQuestions
      .filter((_, i) => i !== idx)
      .map((q, i) => ({ ...q, question_number: i + 1 }));
    setManualQuestions(next);
    setManualActiveIdx(Math.max(0, idx - 1));
  };

  const handleLoadCodeIntoBuilder = () => {
    if (parsedMcqCode.questions.length === 0) return;
    setManualQuestions(parsedMcqCode.questions);
    setManualActiveIdx(0);
    setManualInputTab('builder');
  };

  const handlePromptBlurOrApply = (newPrompt: string) => {
    const parsed = parseNaturalLanguagePrompt(newPrompt, {
      quizDate: config.quizDate,
      language: config.language,
      category: config.category,
      questionCount: config.questionCount,
      aspectRatio: config.aspectRatio,
    });
    onChangeConfig({
      ...config,
      prompt: newPrompt,
      questionCount: parsed.questionCount,
      language: parsed.language,
      category: parsed.category,
      quizDate: parsed.quizDate,
      aspectRatio: parsed.aspectRatio,
    });
  };

  const effectiveQuestionCount =
    studioMode === 'manual' ? manualReadyQuestions.length : config.questionCount;
  const effectiveCountdown =
    studioMode === 'manual' ? manualCountdown : (detectedFromPrompt?.countdownDuration ?? 10);

  return (
    <div className="space-y-8">
      {/* Hero Prompt & Manual Composer */}
      <section className="rounded-xl border border-slate-400/15 bg-[#0C1A36] p-6 md:p-8">
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
                {studioMode === 'ai'
                  ? 'Automated Current Affairs Quiz Video Studio'
                  : 'Manual Quiz & Template Video Renderer'}
              </h1>
              <p className="mt-1.5 text-sm text-slate-300 max-w-2xl">
                {studioMode === 'ai'
                  ? 'Describe the quiz video you want. The studio researches official sources, builds verified 4-option MCQs, renders template slides, records narration, adds a countdown timer, and exports your MP4.'
                  : 'Submit your own questions, options A–D, answers, or paste MCQ code (JSON or plain text). Slides, narration, countdown timer, and MP4 render directly from your selected HTML + CSS template.'}
              </p>
            </div>
            <div className="flex flex-col items-start md:items-end gap-2 shrink-0">
              <div
                role="tablist"
                aria-label="Quiz Creation Mode"
                className="inline-flex rounded-lg border border-slate-400/20 bg-[#061024] p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={studioMode === 'ai'}
                  onClick={() => setStudioMode('ai')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    studioMode === 'ai'
                      ? 'bg-[#FFCC39] text-[#17264A]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  AI Research & Generate
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={studioMode === 'manual'}
                  onClick={() => setStudioMode('manual')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    studioMode === 'manual'
                      ? 'bg-[#FFCC39] text-[#17264A]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  Manual Questions & MCQ Code
                </button>
              </div>
              {activeProject && (
                <div className="text-xs text-slate-300 tabular-nums">
                  Active: <span className="font-semibold text-[#FFCC39]">{activeProject.title}</span>
                </div>
              )}
            </div>
          </div>

          {studioMode === 'ai' ? (
            /* Conversational AI Prompt Input */
            <div className="space-y-3">
              <label htmlFor="quiz-prompt-input" className="block text-sm font-medium text-slate-200">
                AI Video Prompt
              </label>
              <div className="flex flex-col gap-3">
                <textarea
                  id="quiz-prompt-input"
                  rows={3}
                  value={config.prompt}
                  onChange={(e) => handlePromptBlurOrApply(e.target.value)}
                  placeholder="Ask me to create a quiz video... e.g. Make today's top 20 current affairs questions video in Hindi."
                  className="w-full rounded-lg border border-slate-400/25 bg-[#061024] px-4 py-3 text-base text-white placeholder:text-slate-500 focus:border-[#FFCC39] focus:outline-none"
                />
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span>Try:</span>
                  {QUICK_PROMPTS.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => handlePromptBlurOrApply(sample)}
                      className="rounded-md border border-slate-400/15 bg-[#102247] px-2.5 py-1 text-left text-xs text-slate-300 hover:border-[#FFCC39]/40 hover:text-white transition-colors"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            /* Manual Questions Builder + Paste MCQ Code */
            <div className="space-y-4 rounded-xl border border-slate-400/15 bg-[#061024]/70 p-4 sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-400/10 pb-3">
                <div className="inline-flex rounded-lg border border-slate-400/20 bg-[#0C1A36] p-1 self-start">
                  <button
                    type="button"
                    onClick={() => setManualInputTab('builder')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      manualInputTab === 'builder'
                        ? 'bg-[#102247] text-[#FFCC39] border border-[#FFCC39]/30'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <ListPlus className="h-3.5 w-3.5" />
                    Form Builder ({validBuilderQuestions.length} ready)
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualInputTab('code')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      manualInputTab === 'code'
                        ? 'bg-[#102247] text-[#FFCC39] border border-[#FFCC39]/30'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    Paste MCQ Code (JSON / Text)
                  </button>
                </div>

                <div className="text-xs text-slate-400">
                  No AI generation calls — renders directly with your selected template
                </div>
              </div>

              {manualInputTab === 'builder' ? (
                <div className="space-y-4">
                  {/* Question Selector Bar */}
                  <div className="flex flex-wrap items-center gap-2">
                    {manualQuestions.map((q, idx) => {
                      const isFilled =
                        q.question.trim() &&
                        q.options.A.trim() &&
                        q.options.B.trim() &&
                        q.options.C.trim() &&
                        q.options.D.trim();
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setManualActiveIdx(idx)}
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold transition-colors border ${
                            manualActiveIdx === idx
                              ? 'border-[#FFCC39] bg-[#FFCC39]/15 text-[#FFCC39]'
                              : isFilled
                                ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-300'
                                : 'border-slate-400/20 bg-[#0C1A36] text-slate-300 hover:text-white'
                          }`}
                        >
                          Q{idx + 1}
                        </button>
                      );
                    })}
                    {manualQuestions.length < 50 && (
                      <button
                        type="button"
                        onClick={handleAddManualQuestion}
                        className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-400/30 bg-[#0C1A36] px-3 py-1.5 text-xs font-semibold text-[#FFCC39] hover:border-[#FFCC39]/60"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Question
                      </button>
                    )}
                  </div>

                  {activeManualQuestion && (
                    <div className="space-y-4 rounded-lg border border-slate-400/15 bg-[#0C1A36] p-4">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-mono font-bold text-[#FFCC39]">
                          Question {manualActiveIdx + 1}
                        </span>
                        {manualQuestions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteManualQuestion(manualActiveIdx)}
                            className="inline-flex items-center gap-1 text-xs text-red-400 hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Remove
                          </button>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="manual-question-text"
                          className="block text-xs font-medium text-slate-300 mb-1"
                        >
                          Question Text
                        </label>
                        <textarea
                          id="manual-question-text"
                          rows={2}
                          value={activeManualQuestion.question}
                          onChange={(e) =>
                            updateManualField(manualActiveIdx, { question: e.target.value })
                          }
                          placeholder="Enter your question in Hindi or English..."
                          className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-[#FFCC39] focus:outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {(['A', 'B', 'C', 'D'] as const).map((optKey) => {
                          const isCorrect = activeManualQuestion.correct_answer === optKey;
                          return (
                            <div key={optKey} className="space-y-1">
                              <div className="flex items-center justify-between">
                                <label
                                  htmlFor={`manual-opt-${optKey}`}
                                  className="text-xs font-medium text-slate-300"
                                >
                                  Option {optKey}
                                </label>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateManualField(manualActiveIdx, { correct_answer: optKey })
                                  }
                                  className={`text-xs font-semibold ${
                                    isCorrect
                                      ? 'text-emerald-400'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                >
                                  {isCorrect ? 'Correct Answer' : 'Mark Correct'}
                                </button>
                              </div>
                              <input
                                id={`manual-opt-${optKey}`}
                                type="text"
                                value={activeManualQuestion.options[optKey]}
                                onChange={(e) =>
                                  updateManualOption(manualActiveIdx, optKey, e.target.value)
                                }
                                placeholder={`Option ${optKey}`}
                                className={`w-full rounded-lg border px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none ${
                                  isCorrect
                                    ? 'border-emerald-500/60 bg-emerald-950/25'
                                    : 'border-slate-400/20 bg-[#061024] focus:border-[#FFCC39]'
                                }`}
                              />
                            </div>
                          );
                        })}
                      </div>

                      <div>
                        <label
                          htmlFor="manual-explanation"
                          className="block text-xs font-medium text-slate-300 mb-1"
                        >
                          Explanation (Optional)
                        </label>
                        <input
                          id="manual-explanation"
                          type="text"
                          value={activeManualQuestion.explanation}
                          onChange={(e) =>
                            updateManualField(manualActiveIdx, { explanation: e.target.value })
                          }
                          placeholder="Short factual explanation shown in answer reveal / PDF key..."
                          className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-[#FFCC39] focus:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="manual-mcq-code" className="text-xs font-medium text-slate-300">
                      Paste MCQ Code (JSON array/object or structured Q1 / A) B) C) D) / Answer: text)
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setMcqCodeText(SAMPLE_MCQ_TEXT)}
                        className="rounded-md border border-slate-400/20 bg-[#0C1A36] px-2.5 py-1 text-xs text-slate-200 hover:border-[#FFCC39]/40"
                      >
                        Insert Sample Text
                      </button>
                      <button
                        type="button"
                        onClick={() => setMcqCodeText(SAMPLE_MCQ_JSON)}
                        className="rounded-md border border-slate-400/20 bg-[#0C1A36] px-2.5 py-1 text-xs text-slate-200 hover:border-[#FFCC39]/40"
                      >
                        Insert Sample JSON
                      </button>
                    </div>
                  </div>

                  <textarea
                    id="manual-mcq-code"
                    rows={9}
                    value={mcqCodeText}
                    onChange={(e) => setMcqCodeText(e.target.value)}
                    placeholder={`Paste JSON or plain text MCQs, e.g.:\nQ1. Question text?\nA) Option 1\nB) Option 2\nC) Option 3\nD) Option 4\nAnswer: B\nExplanation: Short detail.`}
                    className="w-full rounded-lg border border-slate-400/25 bg-[#0C1A36] px-3.5 py-3 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-[#FFCC39] focus:outline-none"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs">
                      {parsedMcqCode.format === 'empty' ? (
                        <span className="text-slate-400">
                          Supports JSON arrays, {`{"questions": [...]}`}, or numbered Q1–Q50 text blocks.
                        </span>
                      ) : parsedMcqCode.errors.length > 0 ? (
                        <span className="text-red-300">{parsedMcqCode.errors[0]}</span>
                      ) : (
                        <span className="text-emerald-300 font-medium">
                          Detected {parsedMcqCode.questions.length} valid MCQ
                          {parsedMcqCode.questions.length === 1 ? '' : 's'} ({parsedMcqCode.format.toUpperCase()}).
                        </span>
                      )}
                    </div>

                    {parsedMcqCode.questions.length > 0 && (
                      <button
                        type="button"
                        onClick={handleLoadCodeIntoBuilder}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#102247] px-3 py-1.5 text-xs font-semibold text-white hover:border-[#FFCC39]/50"
                      >
                        Load {parsedMcqCode.questions.length} into Form Builder
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Configuration Controls Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 pt-2 border-t border-slate-400/10">
            <div>
              <label htmlFor="cfg-date" className="block text-xs font-medium text-slate-300 mb-1.5">
                Quiz Date
              </label>
              <input
                id="cfg-date"
                type="date"
                value={config.quizDate}
                onChange={(e) => onChangeConfig({ ...config, quizDate: e.target.value })}
                className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-sm text-white tabular-nums focus:border-[#FFCC39] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="cfg-lang" className="block text-xs font-medium text-slate-300 mb-1.5">
                Language & Voice
              </label>
              <select
                id="cfg-lang"
                value={config.language}
                onChange={(e) => onChangeConfig({ ...config, language: e.target.value })}
                className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-sm text-white focus:border-[#FFCC39] focus:outline-none"
              >
                <option value="Hindi">Hindi</option>
                <option value="English">English</option>
                <option value="Bilingual (Hindi + English)">Bilingual (Hindi + English)</option>
              </select>
            </div>

            {studioMode === 'ai' ? (
              <div>
                <label htmlFor="cfg-count" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Questions
                </label>
                <input
                  id="cfg-count"
                  type="number"
                  min={1}
                  max={50}
                  value={config.questionCount}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      questionCount: Math.max(1, Math.min(50, Number(e.target.value) || 20)),
                    })
                  }
                  className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-sm text-white tabular-nums focus:border-[#FFCC39] focus:outline-none"
                />
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label htmlFor="cfg-manual-title" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Video Title (Optional)
                  </label>
                  <input
                    id="cfg-manual-title"
                    type="text"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder={`${config.category} Quiz`}
                    className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-[#FFCC39] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-manual-timer" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Timer (s)
                  </label>
                  <input
                    id="cfg-manual-timer"
                    type="number"
                    min={3}
                    max={30}
                    value={manualCountdown}
                    onChange={(e) =>
                      setManualCountdown(Math.max(3, Math.min(30, Number(e.target.value) || 10)))
                    }
                    className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-sm text-white tabular-nums focus:border-[#FFCC39] focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="cfg-category" className="block text-xs font-medium text-slate-300 mb-1.5">
                Category
              </label>
              <select
                id="cfg-category"
                value={config.category}
                onChange={(e) => onChangeConfig({ ...config, category: e.target.value })}
                className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-sm text-white focus:border-[#FFCC39] focus:outline-none"
              >
                <option value="Current Affairs">Current Affairs</option>
                <option value="National Affairs">National Affairs</option>
                <option value="International Affairs">International Affairs</option>
                <option value="Economy & Banking">Economy & Banking</option>
                <option value="Science & Technology">Science & Technology</option>
                <option value="Sports">Sports</option>
              </select>
            </div>

            <div>
              <label htmlFor="cfg-ratio" className="block text-xs font-medium text-slate-300 mb-1.5">
                Aspect Ratio
              </label>
              <select
                id="cfg-ratio"
                value={config.aspectRatio}
                onChange={(e) => onChangeConfig({ ...config, aspectRatio: e.target.value as AspectRatio })}
                className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-sm text-white focus:border-[#FFCC39] focus:outline-none"
              >
                <option value="9:16">9:16 Vertical (1080×1920)</option>
                <option value="16:9">16:9 YouTube (1920×1080)</option>
                <option value="1:1">1:1 Square (1080×1080)</option>
              </select>
            </div>

            <div>
              <label htmlFor="cfg-template" className="block text-xs font-medium text-slate-300 mb-1.5">
                Slide Template
              </label>
              <select
                id="cfg-template"
                value={config.templateId ?? ''}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    templateId: e.target.value ? Number(e.target.value) : null,
                  })
                }
                className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-sm text-white focus:border-[#FFCC39] focus:outline-none"
              >
                {templates.length === 0 && <option value="">Classic Navy & Gold (Default)</option>}
                {templates.map((t) => (
                  <option key={t.id ?? t.name} value={t.id ?? ''}>
                    {t.name} {t.isDefault ? '(Default)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Video Engine & 60s Chunk Transition Controls */}
          <div className="flex flex-col gap-4 rounded-lg border border-slate-400/15 bg-[#061024]/80 p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-200">
                Video Rendering & 60s Chunk Merge
              </div>
              {config.videoEngine === 'json2video' ? (
                json2videoConfigured ? (
                  <>
                    <p className="text-xs text-emerald-300">
                      {shotstackConfigured
                        ? 'JSON2Video primary + Shotstack fallback active — renders in ≤60s chunks and merges into one MP4 with smooth transitions.'
                        : 'JSON2Video API key active — renders in ≤60s chunks and merges into one MP4 with smooth transitions.'}
                    </p>
                    {!shotstackConfigured && (
                      <p className="text-xs text-amber-300">
                        Fallback tip: add or update <span className="font-mono font-semibold">SHOTSTACK_API_KEY</span> in AI Studio{' '}
                        <span className="font-semibold text-white">Settings &gt; Secrets</span> (secure masked variable) for automatic Shotstack fallback if JSON2Video credits run out.
                      </p>
                    )}
                  </>
                ) : shotstackConfigured ? (
                  <p className="text-xs text-emerald-300">
                    Shotstack fallback API key active — automatically renders in &le;60s chunks and merges into one MP4 with smooth transitions.
                  </p>
                ) : (
                  <p className="text-xs text-amber-300">
                    Add or update <span className="font-mono font-semibold">SHOTSTACK_API_KEY</span> (or <span className="font-mono font-semibold">JSON2VIDEO_API_KEY</span>) in AI Studio{' '}
                    <span className="font-semibold text-white">Settings &gt; Secrets</span> (secure masked input that stays server-side only).
                  </p>
                )
              ) : config.videoEngine === 'shotstack' ? (
                shotstackConfigured ? (
                  <p className="text-xs text-emerald-300">
                    Shotstack Cloud active — renders &le;60s chunks via <span className="font-mono">SHOTSTACK_API_KEY</span> and merges them with your selected transition.
                  </p>
                ) : (
                  <p className="text-xs text-amber-300">
                    Add or update <span className="font-mono font-semibold">SHOTSTACK_API_KEY</span> in AI Studio{' '}
                    <span className="font-semibold text-white">Settings &gt; Secrets</span> (secure masked input that stays server-side only).
                  </p>
                )
              ) : (
                <p className="text-xs text-slate-400">
                  Built-in FFmpeg renders &le;60s chunks directly on the server and merges them with your selected transition.
                </p>
              )}
              {config.skipNarration ? (
                <p className="text-xs text-slate-300">
                  Narration skipped — video renders slides, countdown timer, reveal, and optional BGM without voiceover.
                </p>
              ) : config.ttsProvider === 'deepgram' ? (
                deepgramConfigured ? (
                  <p className="text-xs text-emerald-300">
                    Deepgram TTS active (Flux Hindi / Aura-2 English) for crisp question narration.
                  </p>
                ) : (
                  <p className="text-xs text-amber-300">
                    Add <span className="font-mono font-semibold">DEEPGRAM_API_KEY</span> in AI Studio{' '}
                    <span className="font-semibold text-white">Settings &gt; Secrets</span> for Deepgram Hindi narration, or select Skip Narration.
                  </p>
                )
              ) : (
                <p className="text-xs text-slate-300">
                  Gemini TTS selected for question narration.
                </p>
              )}
              {effectiveQuestionCount > 0 && (
                <p className="text-[11px] text-slate-400 tabular-nums">
                  Estimated batching: ~
                  {Math.max(
                    1,
                    Math.ceil(
                      (effectiveQuestionCount * ((config.skipNarration ? 0 : 6.5) + effectiveCountdown + 3)) /
                        52,
                    ),
                  )}{' '}
                  chunk
                  {Math.ceil(
                    (effectiveQuestionCount * ((config.skipNarration ? 0 : 6.5) + effectiveCountdown + 3)) /
                      52,
                  ) === 1
                    ? ''
                    : 's'}{' '}
                  (&le;60s each) merged with {config.transitionStyle} transition.
                </p>
              )}
              {onOpenApiKeys && (
                <button
                  type="button"
                  onClick={onOpenApiKeys}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#0C1A36] px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-[#FFCC39]/50 hover:text-white transition-colors"
                >
                  <KeyRound className="h-3.5 w-3.5 text-[#FFCC39]" />
                  Configure Default / Own API Keys
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:w-[640px] shrink-0">
              <div>
                <label htmlFor="cfg-engine" className="block text-[11px] font-medium text-slate-400 mb-1">
                  Video Engine
                </label>
                <select
                  id="cfg-engine"
                  value={config.videoEngine}
                  onChange={(e) =>
                    onChangeConfig({ ...config, videoEngine: e.target.value as VideoEngine })
                  }
                  className="w-full rounded-lg border border-slate-400/20 bg-[#0C1A36] px-3 py-2 text-sm text-white focus:border-[#FFCC39] focus:outline-none"
                >
                  <option value="json2video">JSON2Video + Shotstack</option>
                  <option value="shotstack">Shotstack Cloud (60s Chunks)</option>
                  <option value="ffmpeg">Built-in FFmpeg (60s Chunks)</option>
                </select>
              </div>
              <div>
                <label htmlFor="cfg-tts" className="block text-[11px] font-medium text-slate-400 mb-1">
                  Narration Audio
                </label>
                <select
                  id="cfg-tts"
                  value={config.skipNarration ? 'skip' : config.ttsProvider}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === 'skip') {
                      onChangeConfig({ ...config, skipNarration: true });
                    } else {
                      onChangeConfig({
                        ...config,
                        skipNarration: false,
                        ttsProvider: val as TtsProvider,
                      });
                    }
                  }}
                  className="w-full rounded-lg border border-slate-400/20 bg-[#0C1A36] px-3 py-2 text-sm text-white focus:border-[#FFCC39] focus:outline-none"
                >
                  <option value="deepgram">Deepgram Hindi/EN TTS</option>
                  <option value="gemini">Gemini TTS</option>
                  <option value="skip">Skip Narration Step</option>
                </select>
              </div>
              <div>
                <label htmlFor="cfg-transition" className="block text-[11px] font-medium text-slate-400 mb-1">
                  Chunk Transition
                </label>
                <select
                  id="cfg-transition"
                  value={config.transitionStyle}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      transitionStyle: e.target.value as ChunkTransition,
                    })
                  }
                  className="w-full rounded-lg border border-slate-400/20 bg-[#0C1A36] px-3 py-2 text-sm text-white focus:border-[#FFCC39] focus:outline-none"
                >
                  <option value="fade">Crossfade (Smooth)</option>
                  <option value="slideleft">Slide Left</option>
                  <option value="wipeleft">Wipe Left</option>
                  <option value="dissolve">Dissolve</option>
                  <option value="none">Direct Cut (No Transition)</option>
                </select>
              </div>
            </div>
          </div>

          <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Pipeline target:</span>
            <span className="text-slate-200 font-medium tabular-nums">
              {effectiveQuestionCount} Question{effectiveQuestionCount === 1 ? '' : 's'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-200 font-medium">{config.language}</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-200 font-medium">{config.category}</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-200 font-medium tabular-nums">{config.quizDate}</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-200 font-medium">{config.aspectRatio} MP4</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-200 font-medium tabular-nums">
              {effectiveCountdown}s Timer
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-200 font-medium">
              {config.skipNarration
                ? 'Narration Skipped'
                : config.ttsProvider === 'deepgram'
                  ? 'Deepgram TTS'
                  : 'Gemini TTS'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-200 font-medium">
              {config.videoEngine === 'json2video'
                ? shotstackConfigured
                  ? 'JSON2Video → Shotstack Fallback'
                  : 'JSON2Video'
                : config.videoEngine === 'shotstack'
                  ? 'Shotstack'
                  : 'FFmpeg'}{' '}
              (60s chunks + {config.transitionStyle})
            </span>
            {studioMode === 'manual' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#FFCC39] font-medium">Template-Only (No AI)</span>
              </>
            )}
          </div>

          {(!isOnline || activeJob?.status === 'paused') && (
            <div
              role="status"
              data-testid="offline-pause-banner"
              className="flex items-start gap-3 rounded-lg border border-amber-400/40 bg-amber-950/40 px-4 py-3 text-sm text-amber-100"
            >
              <WifiOff className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-semibold text-amber-300">
                  Connection Lost — Processing Paused
                </div>
                <p className="text-xs text-amber-100/90">
                  All completed questions, slides, audio clips, and video chunks are saved. The pipeline will automatically resume from the last checkpoint as soon as internet connection re-establishes.
                </p>
              </div>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-lg border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <div className="flex flex-wrap items-center gap-3">
              {isSignedIn ? (
                studioMode === 'ai' ? (
                  <>
                    <button
                      type="button"
                      disabled={
                        isSubmitting ||
                        !isOnline ||
                        activeJob?.status === 'running' ||
                        activeJob?.status === 'paused'
                      }
                      onClick={onGenerateFullVideo}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#FFCC39] px-5 py-2.5 text-sm font-bold text-[#17264A] hover:bg-[#ffd65c] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      {!isOnline ? (
                        <WifiOff className="h-4 w-4" />
                      ) : isSubmitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Film className="h-4 w-4" />
                      )}
                      {!isOnline ? 'Paused (Offline)' : 'Generate Video'}
                    </button>

                    <button
                      type="button"
                      disabled={
                        isSubmitting ||
                        !isOnline ||
                        activeJob?.status === 'running' ||
                        activeJob?.status === 'paused'
                      }
                      onClick={onGenerateQuestionsOnly}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-400/25 bg-[#102247] px-4 py-2.5 text-sm font-semibold text-white hover:border-[#FFCC39]/50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Search className="h-4 w-4 text-[#FFCC39]" />
                      Research & Review Questions First
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={
                        isSubmitting ||
                        !isOnline ||
                        activeJob?.status === 'running' ||
                        activeJob?.status === 'paused' ||
                        manualReadyQuestions.length === 0
                      }
                      onClick={() =>
                        void onCreateManualProject({
                          title: manualTitle.trim() || undefined,
                          questions: manualReadyQuestions,
                          countdownDuration: manualCountdown,
                          autoRender: true,
                        })
                      }
                      className="inline-flex items-center gap-2 rounded-lg bg-[#FFCC39] px-5 py-2.5 text-sm font-bold text-[#17264A] hover:bg-[#ffd65c] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      {!isOnline ? (
                        <WifiOff className="h-4 w-4" />
                      ) : isSubmitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Film className="h-4 w-4" />
                      )}
                      {!isOnline
                        ? 'Paused (Offline)'
                        : `Render Video from Template (${manualReadyQuestions.length}Q)`}
                    </button>

                    <button
                      type="button"
                      disabled={
                        isSubmitting ||
                        !isOnline ||
                        activeJob?.status === 'running' ||
                        activeJob?.status === 'paused' ||
                        manualReadyQuestions.length === 0
                      }
                      onClick={() =>
                        void onCreateManualProject({
                          title: manualTitle.trim() || undefined,
                          questions: manualReadyQuestions,
                          countdownDuration: manualCountdown,
                          autoRender: false,
                        })
                      }
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-400/25 bg-[#102247] px-4 py-2.5 text-sm font-semibold text-white hover:border-[#FFCC39]/50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ListPlus className="h-4 w-4 text-[#FFCC39]" />
                      Save & Review in Questions Tab
                    </button>
                  </>
                )
              ) : (
                <button
                  type="button"
                  onClick={onSignIn}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#FFCC39] px-5 py-2.5 text-sm font-bold text-[#17264A] hover:bg-[#ffd65c] transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="h-4 w-4" />
                  {studioMode === 'manual'
                    ? 'Sign in with Google to Render Template Video'
                    : 'Sign in with Google to Generate & Save Video'}
                </button>
              )}
            </div>

            <div className="flex items-center gap-4 text-xs text-slate-400">
              <button
                type="button"
                onClick={() => onNavigateTab('templates')}
                className="hover:text-[#FFCC39] transition-colors underline underline-offset-4"
              >
                Customize HTML/CSS Template
              </button>
              {activeProject && activeProject.questions.length > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('questions')}
                  className="inline-flex items-center gap-1 text-[#FFCC39] hover:underline underline-offset-4"
                >
                  Review {activeProject.questions.length} Questions
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Real-time Backend Job Progress Tracker */}
      {activeJob ? (
        <section className="rounded-xl border border-slate-400/15 bg-[#0C1A36] p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-400/10 pb-4">
            <div>
              <h2 className="text-lg font-semibold text-white">
                Automation Pipeline Progress
              </h2>
              <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                Job #{activeJob.id} · Status:{' '}
                <span className={activeJob.status === 'paused' ? 'text-amber-300 font-semibold' : ''}>
                  {activeJob.status === 'paused' ? 'paused (waiting for connection)' : activeJob.status}
                </span>
                {activeJob.estimatedRemainingSec != null && activeJob.status === 'running'
                  ? ` · Est. remaining: ~${
                      activeJob.estimatedRemainingSec >= 60
                        ? `${Math.floor(activeJob.estimatedRemainingSec / 60)}m ${activeJob.estimatedRemainingSec % 60}s`
                        : `${activeJob.estimatedRemainingSec}s`
                    }`
                  : ''}
              </p>
            </div>

            <div className="flex items-center gap-4">
              <span
                className={`text-2xl font-bold font-mono tabular-nums ${
                  activeJob.status === 'paused' ? 'text-amber-400' : 'text-[#FFCC39]'
                }`}
              >
                {activeJob.progressPercent}%
              </span>
              {activeJob.status === 'paused' && (
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-950/50 px-3 py-1.5 text-xs font-semibold text-amber-200">
                  <PauseCircle className="h-3.5 w-3.5 text-amber-400" />
                  Auto-Resuming on Reconnect
                </span>
              )}
              {activeJob.status === 'failed' && (
                <button
                  type="button"
                  onClick={() => onRetryJob(activeJob.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFCC39] px-3.5 py-2 text-xs font-bold text-[#17264A] hover:bg-[#ffd65c]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Failed Stage
                </button>
              )}
              {activeJob.status === 'completed' && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('media')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                >
                  Open Video & Downloads
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Progress Bar */}
          <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[#061024]">
            <div
              className={`h-full transition-all duration-300 ${
                activeJob.status === 'failed'
                  ? 'bg-red-500'
                  : activeJob.status === 'completed'
                    ? 'bg-emerald-500'
                    : activeJob.status === 'paused'
                      ? 'bg-amber-400'
                      : 'bg-[#FFCC39]'
              }`}
              style={{ width: `${activeJob.progressPercent}%` }}
            />
          </div>

          {activeJob.errorMessage && (
            <div className="mt-4 rounded-lg border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200">
              {activeJob.errorMessage}
            </div>
          )}

          {/* Stage Checklist */}
          <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
            {activeJob.stages.map((st, idx) => (
              <div
                key={st.key}
                className="flex items-center justify-between gap-3 rounded-lg border border-slate-400/10 bg-[#061024]/70 px-4 py-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {st.status === 'completed' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : st.status === 'paused' ? (
                    <PauseCircle className="h-4 w-4 shrink-0 text-amber-400" />
                  ) : st.status === 'in_progress' ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#FFCC39]" />
                  ) : st.status === 'failed' ? (
                    <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
                  ) : (
                    <Clock className="h-4 w-4 shrink-0 text-slate-500" />
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-100 truncate">
                      {idx + 1}. {st.label}
                    </div>
                    {st.detail && (
                      <div className="text-xs text-slate-400 truncate">{st.detail}</div>
                    )}
                  </div>
                </div>
                <span
                  className={`text-xs font-mono tabular-nums shrink-0 ${
                    st.status === 'paused' ? 'text-amber-300' : 'text-slate-300'
                  }`}
                >
                  {st.status === 'completed'
                    ? 'Completed'
                    : st.status === 'paused'
                      ? 'Paused'
                      : st.status === 'in_progress'
                        ? `${st.progress}%`
                        : st.status === 'failed'
                          ? 'Failed'
                          : 'Pending'}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : (
        /* Clear Workflow Overview when Idle */
        <section className="rounded-xl border border-slate-400/15 bg-[#0C1A36] p-6">
          <h2 className="text-base font-semibold text-white">End-to-End Automated Pipeline</h2>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1 border-t border-slate-400/15 pt-3">
              <div className="text-xs font-mono tabular-nums text-[#FFCC39]">01. Research & Verify</div>
              <div className="text-sm font-medium text-white">Grounded Current Affairs</div>
              <p className="text-xs text-slate-400">
                Searches PIB, RBI, ISRO, UN, and verified agencies to extract factual events with citations.
              </p>
            </div>
            <div className="space-y-1 border-t border-slate-400/15 pt-3">
              <div className="text-xs font-mono tabular-nums text-[#FFCC39]">02. 40 PNG Slides</div>
              <div className="text-sm font-medium text-white">Single-Template Dual Mode</div>
              <p className="text-xs text-slate-400">
                Renders unmarked and green answer-highlighted PNGs using your HTML & CSS template.
              </p>
            </div>
            <div className="space-y-1 border-t border-slate-400/15 pt-3">
              <div className="text-xs font-mono tabular-nums text-[#FFCC39]">03. Hindi Narration</div>
              <div className="text-sm font-medium text-white">Natural AI Voice</div>
              <p className="text-xs text-slate-400">
                Generates crisp per-question Hindi audio without spoiling the correct answer early.
              </p>
            </div>
            <div className="space-y-1 border-t border-slate-400/15 pt-3">
              <div className="text-xs font-mono tabular-nums text-[#FFCC39]">04. FFmpeg MP4</div>
              <div className="text-sm font-medium text-white">Timer + Reveal Sequence</div>
              <p className="text-xs text-slate-400">
                Combines unmarked slide, voice, 10s countdown timer, and 3s marked reveal into MP4.
              </p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
