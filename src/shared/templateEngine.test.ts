import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_TEMPLATE_CSS, DEFAULT_TEMPLATE_HTML } from './defaultTemplate.ts';
import {
  escapeHtml,
  renderQuizHtml,
  sanitizeHtmlTemplate,
  validateTemplatePlaceholders,
} from './templateEngine.ts';
import type { QuizQuestionData } from './types.ts';

const sampleQuestion: QuizQuestionData = {
  question_number: 1,
  question: 'भारत और कनाडा ने <CEPA> वार्ता के बाद वर्ष 2030 तक व्यापार का लक्ष्य कितना रखा है?',
  options: {
    A: '25 बिलियन डॉलर',
    B: '50 बिलियन डॉलर',
    C: '75 बिलियन डॉलर',
    D: '100 बिलियन डॉलर',
  },
  correct_answer: 'B',
  explanation: 'दोनों देशों ने 2030 तक 50 बिलियन डॉलर का लक्ष्य रखा है।',
  category: 'International Affairs',
  source_url: 'https://pib.gov.in',
  published_date: '2026-12-16',
};

test('default template contains all required placeholders', () => {
  const result = validateTemplatePlaceholders(DEFAULT_TEMPLATE_HTML);
  assert.equal(result.valid, true);
  assert.deepEqual(result.missing, []);
});

test('missing placeholders are detected by validator', () => {
  const result = validateTemplatePlaceholders('<div>{{ PAGE_TITLE }}</div>');
  assert.equal(result.valid, false);
  assert.ok(result.missing.includes('QUESTION_TEXT'));
  assert.ok(result.missing.includes('OPTION_A'));
});

test('escapeHtml neutralizes HTML injection characters', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
});

test('sanitizeHtmlTemplate strips script tags and inline handlers', () => {
  const dirty = '<div onclick="evil()">Hello</div><script>alert(1)</script>';
  const clean = sanitizeHtmlTemplate(dirty);
  assert.ok(!clean.includes('<script>'));
  assert.ok(!clean.includes('onclick'));
  assert.ok(clean.includes('Hello'));
});

test('unmarked and marked modes render from the single template with escaped text', () => {
  const unmarked = renderQuizHtml({
    htmlCode: DEFAULT_TEMPLATE_HTML,
    cssCode: DEFAULT_TEMPLATE_CSS,
    question: sampleQuestion,
    totalQuestions: 20,
    pageTitle: 'Current Affairs Quiz',
    quizDate: '2026-12-16',
    quizCategory: 'Current Affairs',
    mode: 'unmarked',
  });

  const marked = renderQuizHtml({
    htmlCode: DEFAULT_TEMPLATE_HTML,
    cssCode: DEFAULT_TEMPLATE_CSS,
    question: sampleQuestion,
    totalQuestions: 20,
    pageTitle: 'Current Affairs Quiz',
    quizDate: '2026-12-16',
    quizCategory: 'Current Affairs',
    mode: 'marked',
    showAnswerBadge: true,
  });

  assert.ok(unmarked.includes('&lt;CEPA&gt;'));
  assert.ok(!unmarked.includes('quiz-option-correct'));
  assert.ok(!unmarked.includes('सही उत्तर'));

  assert.ok(marked.includes('&lt;CEPA&gt;'));
  assert.ok(marked.includes('data-option="B"'));
  assert.ok(marked.includes('quiz-option-correct'));
  assert.ok(marked.includes('सही उत्तर'));
});
