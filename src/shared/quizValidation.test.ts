import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatQuizCsv,
  parseManualMcqInput,
  parseNaturalLanguagePrompt,
  validateAndNormalizeQuestions,
} from './quizValidation.ts';

test('parseNaturalLanguagePrompt extracts defaults and overrides', () => {
  const parsedDefault = parseNaturalLanguagePrompt(
    "Make today's top 20 current affairs questions video in Hindi.",
    {},
    '2026-12-16',
  );
  assert.equal(parsedDefault.questionCount, 20);
  assert.equal(parsedDefault.language, 'Hindi');
  assert.equal(parsedDefault.category, 'Current Affairs');
  assert.equal(parsedDefault.quizDate, '2026-12-16');
  assert.equal(parsedDefault.aspectRatio, '9:16');
  assert.equal(parsedDefault.countdownDuration, 10);

  const parsedCustom = parseNaturalLanguagePrompt(
    'Create 12 Sports quiz questions in English 16:9 landscape with 5 second timer for 2026-12-15',
    {},
    '2026-12-16',
  );
  assert.equal(parsedCustom.questionCount, 12);
  assert.equal(parsedCustom.language, 'English');
  assert.equal(parsedCustom.category, 'Sports');
  assert.equal(parsedCustom.quizDate, '2026-12-15');
  assert.equal(parsedCustom.aspectRatio, '16:9');
  assert.equal(parsedCustom.countdownDuration, 5);
});

test('validateAndNormalizeQuestions deduplicates and flags invalid sources', () => {
  const input = [
    {
      question: 'Which agency launched X mission?',
      options: { A: 'ISRO', B: 'NASA', C: 'ESA', D: 'JAXA' },
      correct_answer: 'A',
      explanation: 'ISRO launched X mission.',
      category: 'Science & Technology',
      source_url: 'https://isro.gov.in/mission-x',
      published_date: '2026-12-16',
    },
    {
      // Duplicate question
      question: 'Which agency launched X mission?!',
      options: { A: 'ISRO', B: 'NASA', C: 'ESA', D: 'JAXA' },
      correct_answer: 'A',
    },
    {
      question: 'Missing source question',
      options: { A: '1', B: '2', C: '3', D: '4' },
      correct_answer: 'C',
      source_url: '',
    },
  ];

  const normalized = validateAndNormalizeQuestions(input, 20);
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].question_number, 1);
  assert.equal(normalized[0].verification_status, 'verified');
  assert.equal(normalized[1].question_number, 2);
  assert.equal(normalized[1].verification_status, 'uncertain');
});

test('formatQuizCsv outputs valid header and escaped cells', () => {
  const csv = formatQuizCsv([
    {
      question_number: 1,
      question: 'Test "quoted", question?',
      options: { A: 'Opt A', B: 'Opt B', C: 'Opt C', D: 'Opt D' },
      correct_answer: 'C',
      explanation: 'Short explanation',
      category: 'National Affairs',
      source_url: 'https://pib.gov.in',
      published_date: '2026-12-16',
    },
  ]);

  const lines = csv.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].startsWith('Q.No,Question,Option A'));
  assert.ok(lines[1].includes('"Test ""quoted"", question?"'));
});

test('parseManualMcqInput parses fenced JSON and structured Hindi/English text MCQs', () => {
  const jsonInput = `\`\`\`json
  [
    {
      "question": "भारत का पहला AI विश्वविद्यालय कहाँ खुलेगा?",
      "options": { "A": "मुंबई", "B": "पुणे", "C": "दिल्ली", "D": "जयपुर" },
      "correct_answer": "A",
      "explanation": "महाराष्ट्र सरकार की घोषणा"
    }
  ]
  \`\`\``;
  const jsonResult = parseManualMcqInput(jsonInput, {
    category: 'National Affairs',
    quizDate: '2026-12-16',
  });
  assert.equal(jsonResult.format, 'json');
  assert.equal(jsonResult.errors.length, 0);
  assert.equal(jsonResult.questions.length, 1);
  assert.equal(jsonResult.questions[0].correct_answer, 'A');
  assert.equal(jsonResult.questions[0].verification_status, 'edited');
  assert.equal(jsonResult.questions[0].category, 'National Affairs');

  const textInput = `
Q1. भारतीय रिजर्व बैंक (RBI) की स्थापना किस वर्ष हुई थी?
A) 1935
B) 1947
C) 1950
D) 1969
सही उत्तर: A
व्याख्या: RBI की स्थापना 1 अप्रैल 1935 को हुई थी।

2. Which space agency operates Chandrayaan-3?
(A) NASA
(B) ISRO
(C) ESA
(D) Roscosmos
Ans: B
`;
  const textResult = parseManualMcqInput(textInput, { category: 'Current Affairs' });
  assert.equal(textResult.format, 'text');
  assert.equal(textResult.errors.length, 0);
  assert.equal(textResult.questions.length, 2);
  assert.equal(textResult.questions[0].options.A, '1935');
  assert.equal(textResult.questions[0].correct_answer, 'A');
  assert.equal(textResult.questions[1].options.B, 'ISRO');
  assert.equal(textResult.questions[1].correct_answer, 'B');
});
