import { useMemo, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { html as htmlLang } from '@codemirror/lang-html';
import { css as cssLang } from '@codemirror/lang-css';
import { oneDark } from '@codemirror/theme-one-dark';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Eye,
  RotateCcw,
  Save,
  Star,
  Trash2,
} from './Icons';
import {
  DEFAULT_TEMPLATE_CSS,
  DEFAULT_TEMPLATE_HTML,
  DEFAULT_TEMPLATE_NAME,
} from '../shared/defaultTemplate';
import {
  extractHtmlBodyAndStyle,
  OPTIONAL_PLACEHOLDERS,
  renderQuizHtml,
  REQUIRED_PLACEHOLDERS,
  validateTemplatePlaceholders,
} from '../shared/templateEngine';
import { SAMPLE_PREVIEW_QUESTIONS } from '../shared/sampleQuiz';
import type { AspectRatio, QuizQuestionData, TemplateData } from '../shared/types';

interface TemplateEditorViewProps {
  templates: TemplateData[];
  selectedTemplateId: number | null;
  previewQuestion: QuizQuestionData;
  totalQuestions: number;
  pageTitle: string;
  quizDate: string;
  quizCategory: string;
  aspectRatio: AspectRatio;
  isSignedIn: boolean;
  onSelectTemplate: (id: number) => void;
  onSaveTemplate: (payload: {
    id?: number;
    name: string;
    htmlCode: string;
    cssCode: string;
    isDefault?: boolean;
  }) => Promise<void>;
  onDeleteTemplate: (id: number) => Promise<void>;
}

export function TemplateEditorView({
  templates,
  selectedTemplateId,
  previewQuestion,
  totalQuestions,
  pageTitle,
  quizDate,
  quizCategory,
  aspectRatio,
  isSignedIn,
  onSelectTemplate,
  onSaveTemplate,
  onDeleteTemplate,
}: TemplateEditorViewProps) {
  const activeSaved =
    templates.find((t) => t.id === selectedTemplateId) ??
    templates.find((t) => t.isDefault) ??
    templates[0];

  const [tplName, setTplName] = useState(activeSaved?.name ?? DEFAULT_TEMPLATE_NAME);
  const [htmlCode, setHtmlCode] = useState(activeSaved?.htmlCode ?? DEFAULT_TEMPLATE_HTML);
  const [cssCode, setCssCode] = useState(activeSaved?.cssCode ?? DEFAULT_TEMPLATE_CSS);
  const [editorMode, setEditorMode] = useState<'html' | 'css'>('html');
  const [previewMode, setPreviewMode] = useState<'unmarked' | 'marked'>('unmarked');
  const [showAnswerBadge, setShowAnswerBadge] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteBuffer, setPasteBuffer] = useState('');

  const [loadedId, setLoadedId] = useState<number | undefined>(activeSaved?.id);
  if (activeSaved?.id !== loadedId) {
    setLoadedId(activeSaved?.id);
    if (activeSaved) {
      setTplName(activeSaved.name);
      setHtmlCode(activeSaved.htmlCode);
      setCssCode(activeSaved.cssCode);
    }
  }

  const validation = useMemo(() => validateTemplatePlaceholders(htmlCode), [htmlCode]);

  const previewSrcDoc = useMemo(() => {
    const q = previewQuestion ?? SAMPLE_PREVIEW_QUESTIONS[0];
    const baseHtml = renderQuizHtml({
      htmlCode,
      cssCode,
      question: q,
      totalQuestions: totalQuestions || 20,
      pageTitle: pageTitle || 'Current Affairs Quiz',
      quizDate: quizDate || '2026-12-16',
      quizCategory: quizCategory || 'Current Affairs',
      mode: previewMode,
      showAnswerBadge,
      aspectRatio,
      scaleForRender: false,
    });
    return baseHtml.replace(
      '</style>',
      'body { zoom: 0.62; display: flex; align-items: flex-start; justify-content: center; min-height: auto; padding: 18px; }\n</style>',
    );
  }, [htmlCode, cssCode, previewQuestion, totalQuestions, pageTitle, quizDate, quizCategory, previewMode, showAnswerBadge, aspectRatio]);

  const handleResetToDefault = () => {
    setHtmlCode(DEFAULT_TEMPLATE_HTML);
    setCssCode(DEFAULT_TEMPLATE_CSS);
    setTplName(DEFAULT_TEMPLATE_NAME);
    setStatusMsg('Restored default HTML & CSS template.');
  };

  const handleApplyPastedDocument = () => {
    if (!pasteBuffer.trim()) return;
    const { html, css } = extractHtmlBodyAndStyle(pasteBuffer);
    if (html) setHtmlCode(html);
    if (css) setCssCode(css);
    setShowPasteModal(false);
    setPasteBuffer('');
    setStatusMsg('Extracted HTML and internal CSS from pasted template.');
  };

  const handleSave = async (asNew = false, makeDefault = false) => {
    if (!validation.valid) {
      setStatusMsg(`Cannot save: missing ${validation.missing.join(', ')}`);
      return;
    }
    setSaving(true);
    setStatusMsg(null);
    try {
      await onSaveTemplate({
        id: asNew ? undefined : activeSaved?.id,
        name: asNew ? `${tplName} (Copy)` : tplName,
        htmlCode,
        cssCode,
        isDefault: makeDefault || activeSaved?.isDefault,
      });
      setStatusMsg(makeDefault ? 'Saved and set as default template.' : 'Template saved.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to save template.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-400/15 bg-[#0C1A36] p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label htmlFor="tpl-select" className="block text-xs text-slate-400 mb-1">
              Saved Templates
            </label>
            <select
              id="tpl-select"
              value={activeSaved?.id ?? ''}
              onChange={(e) => onSelectTemplate(Number(e.target.value))}
              className="rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-sm text-white focus:border-[#FFCC39] focus:outline-none"
            >
              {templates.length === 0 && <option value="">{DEFAULT_TEMPLATE_NAME} (Default)</option>}
              {templates.map((t) => (
                <option key={t.id ?? t.name} value={t.id ?? ''}>
                  {t.name} {t.isDefault ? '★ Default' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="tpl-name" className="block text-xs text-slate-400 mb-1">
              Template Name
            </label>
            <input
              id="tpl-name"
              type="text"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              className="rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-sm text-white focus:border-[#FFCC39] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowPasteModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#102247] px-3 py-2 text-xs font-semibold text-white hover:border-[#FFCC39]/50 whitespace-nowrap"
          >
            <Code2 className="h-3.5 w-3.5 text-[#FFCC39]" />
            Paste Full HTML+CSS
          </button>

          <button
            type="button"
            onClick={handleResetToDefault}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#061024] px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-300 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset to Default
          </button>

          {isSignedIn && (
            <>
              <button
                type="button"
                disabled={saving || !validation.valid}
                onClick={() => handleSave(false, false)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFCC39] px-3.5 py-2 text-xs font-bold text-[#17264A] hover:bg-[#ffd65c] disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="h-3.5 w-3.5" />
                Save
              </button>

              <button
                type="button"
                disabled={saving || !validation.valid}
                onClick={() => handleSave(true, false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#102247] px-3 py-2 text-xs font-semibold text-white hover:border-[#FFCC39]/40 disabled:opacity-50 whitespace-nowrap"
              >
                Save as New
              </button>

              {activeSaved?.id && !activeSaved.isDefault && (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSave(false, true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#FFCC39]/40 bg-[#FFCC39]/10 px-3 py-2 text-xs font-semibold text-[#FFCC39] hover:bg-[#FFCC39]/20 whitespace-nowrap"
                  >
                    <Star className="h-3.5 w-3.5" />
                    Set Default
                  </button>
                  <button
                    type="button"
                    onClick={() => activeSaved.id && onDeleteTemplate(activeSaved.id)}
                    aria-label="Delete template"
                    className="p-2 rounded-lg border border-red-500/30 text-red-400 hover:bg-red-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Placeholder Validation & Status Bar */}
      <div className="rounded-xl border border-slate-400/15 bg-[#0C1A36] px-5 py-3.5 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            {validation.valid ? (
              <>
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                <span className="text-emerald-300 font-medium">
                  All {REQUIRED_PLACEHOLDERS.length} required placeholders present
                </span>
              </>
            ) : (
              <>
                <AlertTriangle className="h-4 w-4 text-red-400" />
                <span className="text-red-300 font-medium">
                  Missing required placeholders: {validation.missing.join(', ')}
                </span>
              </>
            )}
          </div>
          {statusMsg && <span className="text-xs text-[#FFCC39]">{statusMsg}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-400">
          <span>Required:</span>
          {REQUIRED_PLACEHOLDERS.map((p) => {
            const ok = validation.presentRequired.includes(p);
            return (
              <span key={p} className={ok ? 'text-slate-300' : 'text-red-400 font-semibold'}>
                {`{{ ${p} }}`}
              </span>
            );
          })}
          <span className="text-slate-500">| Optional:</span>
          {OPTIONAL_PLACEHOLDERS.map((p) => (
            <span key={p} className="text-slate-400">{`{{ ${p} }}`}</span>
          ))}
        </div>
      </div>

      {/* Split Editor & Live Dual-Mode Preview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Monaco Editor */}
        <div className="lg:col-span-7 rounded-xl border border-slate-400/15 bg-[#0C1A36] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between border-b border-slate-400/15 px-4 py-2.5 bg-[#08142C]">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#061024]">
              <button
                type="button"
                onClick={() => setEditorMode('html')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  editorMode === 'html'
                    ? 'bg-[#FFCC39] text-[#17264A]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                HTML Markup
              </button>
              <button
                type="button"
                onClick={() => setEditorMode('css')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  editorMode === 'css'
                    ? 'bg-[#FFCC39] text-[#17264A]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Internal CSS
              </button>
            </div>
            <span className="text-xs text-slate-400 font-mono">
              {editorMode === 'html' ? 'template.html' : 'styles.css'}
            </span>
          </div>

          <div className="h-[580px] w-full overflow-auto bg-[#282c34]">
            <CodeMirror
              height="580px"
              theme={oneDark}
              extensions={[editorMode === 'html' ? htmlLang() : cssLang()]}
              value={editorMode === 'html' ? htmlCode : cssCode}
              onChange={(val) => {
                if (editorMode === 'html') setHtmlCode(val);
                else setCssCode(val);
              }}
              basicSetup={{
                lineNumbers: true,
                highlightActiveLineGutter: true,
                foldGutter: true,
                bracketMatching: true,
                autocompletion: true,
                indentOnInput: true,
              }}
              className="text-[13px]"
            />
          </div>
        </div>

        {/* Live Single-Template Dual-Mode Preview */}
        <div className="lg:col-span-5 rounded-xl border border-slate-400/15 bg-[#0C1A36] overflow-hidden flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-400/15 px-4 py-2.5 bg-[#08142C]">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Eye className="h-4 w-4 text-[#FFCC39]" />
              Live Preview
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#061024]">
                <button
                  type="button"
                  onClick={() => setPreviewMode('unmarked')}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                    previewMode === 'unmarked'
                      ? 'bg-[#15519b] text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Unmarked
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('marked')}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                    previewMode === 'marked'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Answer Marked
                </button>
              </div>
            </div>
          </div>

          {previewMode === 'marked' && (
            <div className="flex items-center justify-between px-4 py-2 border-b border-slate-400/10 bg-[#071631] text-xs text-slate-300">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showAnswerBadge}
                  onChange={(e) => setShowAnswerBadge(e.target.checked)}
                  className="accent-emerald-500"
                />
                Show "सही उत्तर" badge on correct option
              </label>
              <span className="font-mono text-emerald-400">
                Correct: {previewQuestion?.correct_answer ?? 'B'}
              </span>
            </div>
          )}

          <div className="flex-1 bg-[#071b43] p-2">
            <iframe
              title="Quiz Template Live Preview"
              sandbox="allow-same-origin"
              srcDoc={previewSrcDoc}
              className="h-[540px] w-full rounded-lg border-0 bg-[#071b43]"
            />
          </div>
        </div>
      </div>

      {/* Paste Full HTML+CSS Modal */}
      {showPasteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-400/20 bg-[#0C1A36] p-6 space-y-4">
            <h3 className="text-lg font-bold text-white">Paste Full HTML + Internal CSS</h3>
            <p className="text-xs text-slate-300">
              Paste a complete HTML document containing &lt;style&gt;...&lt;/style&gt; and &lt;body&gt;...&lt;/body&gt;. Both parts will be imported independently while preserving your styles.
            </p>
            <textarea
              rows={12}
              value={pasteBuffer}
              onChange={(e) => setPasteBuffer(e.target.value)}
              placeholder="<!DOCTYPE html>..."
              className="w-full rounded-lg border border-slate-400/20 bg-[#061024] p-3 font-mono text-xs text-slate-100 focus:border-[#FFCC39] focus:outline-none"
            />
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="rounded-lg border border-slate-400/20 px-4 py-2 text-xs font-medium text-slate-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleApplyPastedDocument}
                className="rounded-lg bg-[#FFCC39] px-4 py-2 text-xs font-bold text-[#17264A] hover:bg-[#ffd65c]"
              >
                Import HTML & CSS
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
