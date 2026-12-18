import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Plus,
  Save,
  Search,
  Trash2,
} from './Icons';
import type { OptionKey, ProjectDetail, QuizQuestionData } from '../shared/types';
import { SAMPLE_PREVIEW_QUESTIONS } from '../shared/sampleQuiz';
import { parseManualMcqInput } from '../shared/quizValidation';

interface QuestionsEditorViewProps {
  project: ProjectDetail | null;
  authToken: string | null;
  isSignedIn?: boolean;
  isSaving: boolean;
  onSaveQuestions: (questions: QuizQuestionData[]) => Promise<void>;
  onCreateManualProject?: (payload: {
    questions: QuizQuestionData[];
    autoRender: boolean;
  }) => Promise<void>;
  onTriggerRenderImages: () => void;
  onTriggerRenderVideo: () => void;
}

const SAMPLE_IMPORT_CODE = `Q1. भारत के किस शहर में 2026 का राष्ट्रीय विज्ञान सम्मेलन आयोजित किया गया?
A) बेंगलुरु
B) नई दिल्ली
C) हैदराबाद
D) पुणे
Answer: A
Explanation: यह सम्मेलन बेंगलुरु में आयोजित किया गया।`;

export function QuestionsEditorView({
  project,
  authToken,
  isSignedIn = false,
  isSaving,
  onSaveQuestions,
  onCreateManualProject,
  onTriggerRenderImages,
  onTriggerRenderVideo,
}: QuestionsEditorViewProps) {
  const sourceQuestions =
    project && project.questions.length > 0 ? project.questions : SAMPLE_PREVIEW_QUESTIONS;
  const hasActiveProject = Boolean(project && project.questions.length > 0);

  const [drafts, setDrafts] = useState<QuizQuestionData[]>(sourceQuestions);
  const [hasCustomManualEdits, setHasCustomManualEdits] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [searchTerm, setSearchTerm] = useState('');
  const [dirty, setDirty] = useState(false);
  const [showImportDrawer, setShowImportDrawer] = useState(false);
  const [importCode, setImportCode] = useState('');

  // Sync drafts if project ID or question count changes externally
  const [syncedProjectKey, setSyncedProjectKey] = useState<string>('');
  const currentKey = `${project?.id ?? 'sample'}-${sourceQuestions.length}`;
  if (currentKey !== syncedProjectKey) {
    setSyncedProjectKey(currentKey);
    setDrafts(sourceQuestions);
    setHasCustomManualEdits(false);
    setSelectedIndex(0);
    setDirty(false);
  }

  const parsedImport = useMemo(
    () =>
      parseManualMcqInput(importCode, {
        category: project?.category || 'Current Affairs',
        quizDate: project?.quizDate || new Date().toISOString().slice(0, 10),
      }),
    [importCode, project?.category, project?.quizDate],
  );

  // Allow editing whenever user has an active project OR is signed in / actively importing manual questions
  const isReadOnly = !hasActiveProject && !isSignedIn && !hasCustomManualEdits;

  const filtered = drafts.filter((q) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    return (
      q.question.toLowerCase().includes(term) ||
      q.category.toLowerCase().includes(term) ||
      q.options.A.toLowerCase().includes(term) ||
      q.options.B.toLowerCase().includes(term) ||
      q.options.C.toLowerCase().includes(term) ||
      q.options.D.toLowerCase().includes(term)
    );
  });

  const activeQuestion = drafts[selectedIndex] ?? drafts[0];

  const updateQuestionField = (idx: number, patch: Partial<QuizQuestionData>) => {
    setDrafts((prev) =>
      prev.map((q, i) =>
        i === idx ? { ...q, ...patch, verification_status: 'edited' } : q,
      ),
    );
    setHasCustomManualEdits(true);
    setDirty(true);
  };

  const updateOption = (idx: number, key: OptionKey, val: string) => {
    setDrafts((prev) =>
      prev.map((q, i) =>
        i === idx
          ? {
              ...q,
              options: { ...q.options, [key]: val },
              verification_status: 'edited',
            }
          : q,
      ),
    );
    setHasCustomManualEdits(true);
    setDirty(true);
  };

  const addQuestion = () => {
    const nextNum = drafts.length + 1;
    const newQ: QuizQuestionData = {
      question_number: nextNum,
      question: 'नया प्रश्न यहाँ लिखें...',
      options: {
        A: 'विकल्प A',
        B: 'विकल्प B',
        C: 'विकल्प C',
        D: 'विकल्प D',
      },
      correct_answer: 'A',
      explanation: 'तथ्यात्मक विवरण यहाँ जोड़ें।',
      category: project?.category || 'Current Affairs',
      source_url: 'https://pib.gov.in',
      published_date: project?.quizDate || new Date().toISOString().slice(0, 10),
      verification_status: 'edited',
    };
    setDrafts((prev) => [...prev, newQ]);
    setSelectedIndex(drafts.length);
    setHasCustomManualEdits(true);
    setDirty(true);
  };

  const deleteQuestion = (idx: number) => {
    if (drafts.length <= 1) return;
    const next = drafts
      .filter((_, i) => i !== idx)
      .map((q, i) => ({ ...q, question_number: i + 1 }));
    setDrafts(next);
    setSelectedIndex(Math.max(0, idx - 1));
    setHasCustomManualEdits(true);
    setDirty(true);
  };

  const handleApplyImportedMcqs = (mode: 'replace' | 'append') => {
    if (parsedImport.questions.length === 0) return;
    if (mode === 'replace') {
      setDrafts(parsedImport.questions);
      setSelectedIndex(0);
    } else {
      const combined = [...drafts, ...parsedImport.questions].map((q, idx) => ({
        ...q,
        question_number: idx + 1,
      }));
      setDrafts(combined);
      setSelectedIndex(drafts.length);
    }
    setHasCustomManualEdits(true);
    setDirty(true);
    setShowImportDrawer(false);
    setImportCode('');
  };

  const downloadUrl = (type: 'json' | 'csv' | 'pdf') => {
    if (!project || !authToken) return '#';
    return `/api/projects/${project.id}/download/${type}?token=${encodeURIComponent(authToken)}`;
  };

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-400/15 bg-[#0C1A36] p-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-xl font-bold text-white">
            {!hasActiveProject
              ? hasCustomManualEdits
                ? `Manual Quiz Draft (${drafts.length} Questions)`
                : 'Questions & Manual MCQ Editor'
              : `Questions & Fact Verification (${drafts.length})`}
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            {!hasActiveProject
              ? 'Edit these questions directly or import JSON / plain-text MCQ code, then save and render using your selected template.'
              : `${project?.quizDate} · ${project?.category} · ${project?.language} · Single source of truth for PNGs & video`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowImportDrawer((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              showImportDrawer
                ? 'border-[#FFCC39] bg-[#FFCC39]/15 text-[#FFCC39]'
                : 'border-slate-400/25 bg-[#102247] text-white hover:border-[#FFCC39]/50'
            }`}
          >
            <Code2 className="h-3.5 w-3.5 text-[#FFCC39]" />
            Import MCQ Code
          </button>

          {!hasActiveProject && isSignedIn && onCreateManualProject && (
            <>
              <button
                type="button"
                disabled={isSaving || drafts.length === 0}
                onClick={() =>
                  void onCreateManualProject({
                    questions: drafts,
                    autoRender: false,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#102247] px-3.5 py-2 text-xs font-semibold text-white hover:border-[#FFCC39]/50 disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="h-3.5 w-3.5 text-[#FFCC39]" />
                {isSaving ? 'Saving...' : 'Save as Manual Project'}
              </button>
              <button
                type="button"
                disabled={isSaving || drafts.length === 0}
                onClick={() =>
                  void onCreateManualProject({
                    questions: drafts,
                    autoRender: true,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFCC39] px-3.5 py-2 text-xs font-bold text-[#17264A] hover:bg-[#ffd65c] disabled:opacity-50 whitespace-nowrap"
              >
                <Film className="h-3.5 w-3.5" />
                Create & Render Video ({drafts.length}Q)
              </button>
            </>
          )}

          {hasActiveProject && project && authToken && (
            <>
              <a
                href={downloadUrl('json')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs font-medium text-slate-200 hover:border-[#FFCC39]/40 whitespace-nowrap"
              >
                <FileJson className="h-3.5 w-3.5 text-[#FFCC39]" />
                JSON
              </a>
              <a
                href={downloadUrl('csv')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs font-medium text-slate-200 hover:border-[#FFCC39]/40 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
                CSV Key
              </a>
              <a
                href={downloadUrl('pdf')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs font-medium text-slate-200 hover:border-[#FFCC39]/40 whitespace-nowrap"
              >
                <FileText className="h-3.5 w-3.5 text-sky-400" />
                PDF Key
              </a>

              <button
                type="button"
                disabled={isSaving || !dirty}
                onClick={async () => {
                  await onSaveQuestions(drafts);
                  setDirty(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFCC39] px-3.5 py-2 text-xs font-bold text-[#17264A] hover:bg-[#ffd65c] disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="h-3.5 w-3.5" />
                {isSaving ? 'Saving...' : dirty ? 'Save Changes' : 'Saved'}
              </button>

              <button
                type="button"
                onClick={onTriggerRenderImages}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#102247] px-3.5 py-2 text-xs font-semibold text-white hover:border-[#FFCC39]/50 whitespace-nowrap"
              >
                <ImageIcon className="h-3.5 w-3.5 text-[#FFCC39]" />
                Render {drafts.length * 2} PNGs
              </button>

              <button
                type="button"
                onClick={onTriggerRenderVideo}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500 whitespace-nowrap"
              >
                <Film className="h-3.5 w-3.5" />
                Render MP4
              </button>
            </>
          )}
        </div>
      </div>

      {/* Collapsible Import MCQ Code Panel */}
      {showImportDrawer && (
        <div className="rounded-xl border border-[#FFCC39]/30 bg-[#0C1A36] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Import Manual Questions / MCQ Code (JSON or Text)
              </h3>
              <p className="text-xs text-slate-400">
                Paste a JSON array or plain text blocks (`Q1. ...`, `A) ...`, `Answer: A`). You can replace existing questions or append to them.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setImportCode(SAMPLE_IMPORT_CODE)}
              className="rounded-md border border-slate-400/20 bg-[#061024] px-2.5 py-1 text-xs text-slate-200 hover:border-[#FFCC39]/40"
            >
              Insert Sample MCQ
            </button>
          </div>

          <textarea
            rows={7}
            value={importCode}
            onChange={(e) => setImportCode(e.target.value)}
            placeholder={`Paste JSON or structured MCQ text here...`}
            className="w-full rounded-lg border border-slate-400/25 bg-[#061024] px-3.5 py-3 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-[#FFCC39] focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs">
              {parsedImport.format === 'empty' ? (
                <span className="text-slate-400">Waiting for JSON or plain-text MCQs.</span>
              ) : parsedImport.errors.length > 0 ? (
                <span className="text-red-300">{parsedImport.errors[0]}</span>
              ) : (
                <span className="text-emerald-300 font-medium">
                  Detected {parsedImport.questions.length} valid MCQ
                  {parsedImport.questions.length === 1 ? '' : 's'} ({parsedImport.format.toUpperCase()}).
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={parsedImport.questions.length === 0}
                onClick={() => handleApplyImportedMcqs('append')}
                className="rounded-lg border border-slate-400/25 bg-[#102247] px-3 py-1.5 text-xs font-semibold text-white hover:border-[#FFCC39]/50 disabled:opacity-50"
              >
                Append ({parsedImport.questions.length})
              </button>
              <button
                type="button"
                disabled={parsedImport.questions.length === 0}
                onClick={() => handleApplyImportedMcqs('replace')}
                className="rounded-lg bg-[#FFCC39] px-3 py-1.5 text-xs font-bold text-[#17264A] hover:bg-[#ffd65c] disabled:opacity-50"
              >
                Replace All Questions
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Split List + Inspector */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Question List */}
        <div className="lg:col-span-5 rounded-xl border border-slate-400/15 bg-[#0C1A36] p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filter questions or categories..."
                className="w-full rounded-lg border border-slate-400/20 bg-[#061024] pl-9 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-[#FFCC39] focus:outline-none"
              />
            </div>
            {!isReadOnly && (
              <button
                type="button"
                onClick={addQuestion}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-400/25 bg-[#102247] px-3 py-2 text-xs font-semibold text-white hover:border-[#FFCC39]/40 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            )}
          </div>

          <div className="max-h-[600px] overflow-y-auto divide-y divide-slate-400/10">
            {filtered.map((q) => {
              const realIdx = drafts.findIndex((x) => x.question_number === q.question_number);
              const isSelected = realIdx === selectedIndex;
              return (
                <button
                  key={q.question_number}
                  type="button"
                  onClick={() => setSelectedIndex(realIdx)}
                  className={`w-full text-left px-3 py-3 transition-colors ${
                    isSelected ? 'bg-[#102247]' : 'hover:bg-[#061024]/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold tabular-nums text-[#FFCC39]">
                      Q{String(q.question_number).padStart(2, '0')}
                    </span>
                    <span className="text-slate-400 truncate">
                      {q.category} · Answer {q.correct_answer}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${
                        q.verification_status === 'uncertain'
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {q.verification_status === 'uncertain' ? (
                        <AlertTriangle className="h-3 w-3" />
                      ) : (
                        <CheckCircle2 className="h-3 w-3" />
                      )}
                      {q.verification_status === 'uncertain' ? 'Review' : 'Verified'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm text-slate-100 line-clamp-2">{q.question}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Question Editor */}
        {activeQuestion && (
          <div className="lg:col-span-7 rounded-xl border border-slate-400/15 bg-[#0C1A36] p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-400/10 pb-3">
              <div className="flex items-center gap-3">
                <span className="font-mono text-base font-bold tabular-nums text-[#FFCC39]">
                  Question {activeQuestion.question_number}
                </span>
                <span className="text-xs text-slate-400">
                  {activeQuestion.published_date} · {activeQuestion.category}
                </span>
              </div>
              {!isReadOnly && drafts.length > 1 && (
                <button
                  type="button"
                  onClick={() => deleteQuestion(selectedIndex)}
                  aria-label={`Delete question ${activeQuestion.question_number}`}
                  className="inline-flex items-center gap-1 text-xs text-red-400 hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              )}
            </div>

            {activeQuestion.verification_status === 'uncertain' && (
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
                <span>
                  Flagged for manual fact review:{' '}
                  {activeQuestion.verification_note || 'Verify source URL and correct option before rendering.'}
                </span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Question Text
              </label>
              <textarea
                rows={3}
                readOnly={isReadOnly}
                value={activeQuestion.question}
                onChange={(e) => updateQuestionField(selectedIndex, { question: e.target.value })}
                className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3.5 py-2.5 text-sm text-white focus:border-[#FFCC39] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(['A', 'B', 'C', 'D'] as const).map((optKey) => {
                const isCorrect = activeQuestion.correct_answer === optKey;
                return (
                  <div key={optKey} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-300">
                        Option {optKey}
                      </label>
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => updateQuestionField(selectedIndex, { correct_answer: optKey })}
                          className={`text-xs font-semibold ${
                            isCorrect ? 'text-emerald-400' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {isCorrect ? 'Correct Answer' : 'Mark Correct'}
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      readOnly={isReadOnly}
                      value={activeQuestion.options[optKey]}
                      onChange={(e) => updateOption(selectedIndex, optKey, e.target.value)}
                      className={`w-full rounded-lg border px-3 py-2 text-sm text-white focus:outline-none ${
                        isCorrect
                          ? 'border-emerald-500/60 bg-emerald-950/30'
                          : 'border-slate-400/20 bg-[#061024] focus:border-[#FFCC39]'
                      }`}
                    />
                  </div>
                );
              })}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Factual Explanation
              </label>
              <textarea
                rows={2}
                readOnly={isReadOnly}
                value={activeQuestion.explanation}
                onChange={(e) => updateQuestionField(selectedIndex, { explanation: e.target.value })}
                className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3.5 py-2 text-sm text-white focus:border-[#FFCC39] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Category
                </label>
                <input
                  type="text"
                  readOnly={isReadOnly}
                  value={activeQuestion.category}
                  onChange={(e) => updateQuestionField(selectedIndex, { category: e.target.value })}
                  className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white focus:border-[#FFCC39] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Published Date
                </label>
                <input
                  type="date"
                  readOnly={isReadOnly}
                  value={activeQuestion.published_date}
                  onChange={(e) =>
                    updateQuestionField(selectedIndex, { published_date: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white tabular-nums focus:border-[#FFCC39] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Source URL
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="url"
                    readOnly={isReadOnly}
                    value={activeQuestion.source_url}
                    onChange={(e) => updateQuestionField(selectedIndex, { source_url: e.target.value })}
                    className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white focus:border-[#FFCC39] focus:outline-none"
                  />
                  {activeQuestion.source_url && (
                    <a
                      href={activeQuestion.source_url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Open source URL"
                      className="p-2 rounded-lg border border-slate-400/20 bg-[#061024] text-slate-300 hover:text-[#FFCC39]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
