import { ASPECT_RATIO_DIMENSIONS, type AspectRatio, type OptionKey, type QuizQuestionData } from './types.ts';

export const REQUIRED_PLACEHOLDERS = [
  'PAGE_TITLE',
  'QUIZ_DATE',
  'QUIZ_CATEGORY',
  'CURRENT_QUESTION',
  'TOTAL_QUESTIONS',
  'QUESTION_TEXT',
  'OPTION_A',
  'OPTION_B',
  'OPTION_C',
  'OPTION_D',
] as const;

export const OPTIONAL_PLACEHOLDERS = [
  'CORRECT_OPTION',
  'CORRECT_ANSWER',
  'EXPLANATION',
] as const;

export interface TemplateValidationResult {
  valid: boolean;
  missing: string[];
  presentRequired: string[];
  presentOptional: string[];
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function sanitizeHtmlTemplate(rawHtml: string): string {
  let html = rawHtml;
  // Remove script, iframe, object, embed, meta refresh tags
  html = html.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
  html = html.replace(/<\/?(iframe|object|embed|applet|base|form)\b[^>]*>/gi, '');
  // Strip inline event handlers like onclick="..." or onload='...'
  html = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // Neutralize javascript: and data:text/html URIs in href/src
  html = html.replace(/(href|src)\s*=\s*(['"])\s*(?:javascript:|data:text\/html)[^'"]*\2/gi, '$1=$2#$2');
  return html;
}

export function sanitizeCssTemplate(rawCss: string): string {
  let css = rawCss;
  css = css.replace(/@import\b[^;]*;?/gi, '');
  css = css.replace(/expression\s*\(/gi, '/* blocked */(');
  css = css.replace(/behavior\s*:/gi, '/* blocked */:');
  css = css.replace(/url\(\s*['"]?\s*javascript:[^)]*\)/gi, 'none');
  return css;
}

export function extractHtmlBodyAndStyle(inputHtml: string): { html: string; css?: string } {
  let extractedCss: string | undefined;
  const styleMatch = inputHtml.match(/<style\b[^>]*>([\s\S]*?)<\/style>/i);
  if (styleMatch) {
    extractedCss = styleMatch[1].trim();
  }
  const bodyMatch = inputHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) {
    const cleanedBody = bodyMatch[1].replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').trim();
    return { html: cleanedBody, css: extractedCss };
  }
  const cleaned = inputHtml
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<\/?html[^>]*>/gi, '')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .trim();
  return { html: cleaned, css: extractedCss };
}

export function validateTemplatePlaceholders(htmlCode: string): TemplateValidationResult {
  const presentRequired: string[] = [];
  const missing: string[] = [];

  for (const placeholder of REQUIRED_PLACEHOLDERS) {
    const regex = new RegExp(`\\{\\{\\s*${placeholder}\\s*\\}\\}`);
    if (regex.test(htmlCode)) {
      presentRequired.push(placeholder);
    } else {
      missing.push(placeholder);
    }
  }

  const presentOptional: string[] = [];
  for (const placeholder of OPTIONAL_PLACEHOLDERS) {
    const regex = new RegExp(`\\{\\{\\s*${placeholder}\\s*\\}\\}`);
    if (regex.test(htmlCode)) {
      presentOptional.push(placeholder);
    }
  }

  return {
    valid: missing.length === 0,
    missing,
    presentRequired,
    presentOptional,
  };
}

export interface RenderTemplateOptions {
  htmlCode: string;
  cssCode: string;
  question: QuizQuestionData;
  totalQuestions: number;
  pageTitle: string;
  quizDate: string;
  quizCategory: string;
  mode: 'unmarked' | 'marked';
  showAnswerBadge?: boolean;
  aspectRatio?: AspectRatio;
  scaleForRender?: boolean;
}

function replacePlaceholder(template: string, name: string, value: string): string {
  const regex = new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`, 'g');
  return template.replace(regex, () => value);
}

function markCorrectOptionInHtml(html: string, correctOption: OptionKey, showBadge: boolean): string {
  const badgeHtml = showBadge
    ? '<span class="quiz-correct-badge">सही उत्तर</span>'
    : '';

  // Strategy 1: Match elements with data-option="X"
  const dataAttrRegex = new RegExp(
    `(<div\\b[^>]*\\bdata-option\\s*=\\s*["']${correctOption}["'][^>]*)(>)([\\s\\S]*?)(<\\/div>)`,
    'i',
  );
  if (dataAttrRegex.test(html)) {
    return html.replace(dataAttrRegex, (_full, openTag: string, gt: string, inner: string, closeTag: string) => {
      const updatedOpen = /class\s*=/.test(openTag)
        ? openTag.replace(/class\s*=\s*(['"])([^'"]*)\1/i, 'class=$1$2 quiz-option-correct$1')
        : `${openTag} class="quiz-option-correct"`;
      return `${updatedOpen}${gt}${inner}${badgeHtml}${closeTag}`;
    });
  }

  // Strategy 2: Match generic .option blocks containing <span class="option-letter">X</span>
  const letterBlockRegex = new RegExp(
    `(<div\\b[^>]*\\bclass\\s*=\\s*["'][^"']*\\boption\\b[^"']*["'][^>]*>)([\\s\\S]*?<span\\b[^>]*\\boption-letter\\b[^>]*>\\s*${correctOption}\\s*<\\/span>[\\s\\S]*?)(<\\/div>)`,
    'i',
  );
  if (letterBlockRegex.test(html)) {
    return html.replace(letterBlockRegex, (_full, openTag: string, inner: string, closeTag: string) => {
      const updatedOpen = openTag.replace(
        /class\s*=\s*(['"])([^'"]*)\1/i,
        'class=$1$2 quiz-option-correct$1',
      );
      return `${updatedOpen}${inner}${badgeHtml}${closeTag}`;
    });
  }

  return html;
}

export function renderQuizHtml(opts: RenderTemplateOptions): string {
  const { html: extractedBody, css: inlineStyle } = extractHtmlBodyAndStyle(opts.htmlCode);
  const safeBodyTemplate = sanitizeHtmlTemplate(extractedBody);
  const combinedCss = sanitizeCssTemplate(
    opts.cssCode?.trim() ? opts.cssCode : inlineStyle ?? '',
  );

  const q = opts.question;
  const correctOpt = q.correct_answer;
  const correctAnswerText = q.options[correctOpt] ?? '';

  let renderedBody = safeBodyTemplate;
  renderedBody = replacePlaceholder(renderedBody, 'PAGE_TITLE', escapeHtml(opts.pageTitle));
  renderedBody = replacePlaceholder(renderedBody, 'QUIZ_DATE', escapeHtml(opts.quizDate));
  renderedBody = replacePlaceholder(renderedBody, 'QUIZ_CATEGORY', escapeHtml(opts.quizCategory));
  renderedBody = replacePlaceholder(renderedBody, 'CURRENT_QUESTION', escapeHtml(String(q.question_number)));
  renderedBody = replacePlaceholder(renderedBody, 'TOTAL_QUESTIONS', escapeHtml(String(opts.totalQuestions)));
  renderedBody = replacePlaceholder(renderedBody, 'QUESTION_TEXT', escapeHtml(q.question));
  renderedBody = replacePlaceholder(renderedBody, 'OPTION_A', escapeHtml(q.options.A));
  renderedBody = replacePlaceholder(renderedBody, 'OPTION_B', escapeHtml(q.options.B));
  renderedBody = replacePlaceholder(renderedBody, 'OPTION_C', escapeHtml(q.options.C));
  renderedBody = replacePlaceholder(renderedBody, 'OPTION_D', escapeHtml(q.options.D));

  if (opts.mode === 'marked') {
    renderedBody = replacePlaceholder(renderedBody, 'CORRECT_OPTION', escapeHtml(correctOpt));
    renderedBody = replacePlaceholder(renderedBody, 'CORRECT_ANSWER', escapeHtml(correctAnswerText));
    renderedBody = replacePlaceholder(renderedBody, 'EXPLANATION', escapeHtml(q.explanation || ''));
    renderedBody = markCorrectOptionInHtml(renderedBody, correctOpt, opts.showAnswerBadge ?? true);
  } else {
    renderedBody = replacePlaceholder(renderedBody, 'CORRECT_OPTION', '');
    renderedBody = replacePlaceholder(renderedBody, 'CORRECT_ANSWER', '');
    renderedBody = replacePlaceholder(renderedBody, 'EXPLANATION', '');
  }

  const ratio = opts.aspectRatio ?? '9:16';
  const dims = ASPECT_RATIO_DIMENSIONS[ratio];

  // Marked-mode answer highlight CSS (never alters unmarked mode, single template source)
  const markedModeCss = opts.mode === 'marked'
    ? `
      .quiz-option-correct {
        background: #dcfce7 !important;
        border: 3px solid #16a34a !important;
        color: #14532d !important;
        box-shadow: 0 8px 24px rgba(22, 163, 74, 0.28);
      }
      .quiz-option-correct .option-letter {
        background: #16a34a !important;
        color: #ffffff !important;
      }
      .quiz-correct-badge {
        display: inline-flex;
        align-items: center;
        padding: 4px 12px;
        border-radius: 999px;
        background: #16a34a;
        color: #ffffff;
        font-size: 14px;
        font-weight: 700;
        white-space: nowrap;
        flex-shrink: 0;
        margin-left: 8px;
      }
    `
    : '';

  // For full-resolution Playwright rendering (e.g., 1080x1920, 1920x1080, 1080x1080),
  // scale the 600px design canvas cleanly and prevent overflow/cropping.
  let renderScaleCss = '';
  if (opts.scaleForRender) {
    if (ratio === '9:16') {
      renderScaleCss = `
        html, body {
          width: ${dims.width}px;
          height: ${dims.height}px;
          overflow: hidden;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 0;
        }
        .quiz-container {
          width: 600px;
          max-width: 600px;
          transform: scale(1.64);
          transform-origin: center center;
        }
      `;
    } else if (ratio === '16:9') {
      renderScaleCss = `
        html, body {
          width: ${dims.width}px;
          height: ${dims.height}px;
          overflow: hidden;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 40px 80px;
        }
        .quiz-container {
          width: 100%;
          max-width: 1440px;
          transform: scale(1.12);
          transform-origin: center center;
        }
        .options {
          display: grid !important;
          grid-template-columns: 1fr 1fr;
          gap: 20px;
        }
      `;
    } else {
      renderScaleCss = `
        html, body {
          width: ${dims.width}px;
          height: ${dims.height}px;
          overflow: hidden;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 28px;
        }
        .quiz-container {
          width: 600px;
          max-width: 600px;
          transform: scale(1.12);
          transform-origin: center center;
        }
      `;
    }
  }

  return `<!DOCTYPE html>
<html lang="hi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(opts.pageTitle)}</title>
  <style>
    ${combinedCss}
    ${markedModeCss}
    ${renderScaleCss}
  </style>
</head>
<body>
  ${renderedBody}
</body>
</html>`;
}
