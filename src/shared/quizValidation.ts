import type { AspectRatio, OptionKey, QuizQuestionData } from './types.ts';

export interface ParsedPromptSettings {
  questionCount: number;
  language: string;
  category: string;
  quizDate: string;
  aspectRatio: AspectRatio;
  countdownDuration: number;
  pageTitle: string;
}

export function parseNaturalLanguagePrompt(
  prompt: string,
  fallback: Partial<ParsedPromptSettings> = {},
  todayIso = new Date().toISOString().slice(0, 10),
): ParsedPromptSettings {
  const lower = prompt.toLowerCase();

  // Extract question count (e.g., "top 20", "15 questions", "5 mcqs", "25 प्रश्न")
  let questionCount = fallback.questionCount ?? 20;
  const countMatch =
    lower.match(/(?:top|make|create|generate|with)?\s*\b(\d{1,2})\s+(?:[a-z\u0900-\u097f&]+\s+){0,3}(?:questions?|mcqs?|प्रश्न|सवाल)\b/i) ||
    lower.match(/(?:top|make|create|generate)\s+(\d{1,2})\b/i);
  if (countMatch) {
    const parsed = parseInt(countMatch[1], 10);
    if (parsed >= 1 && parsed <= 50) {
      questionCount = parsed;
    }
  }

  // Extract language
  let language = fallback.language ?? 'Hindi';
  if (/\benglish\b|अंग्रेजी/i.test(lower) && !/\bhindi\b|हिंदी/i.test(lower)) {
    language = 'English';
  } else if (/\bbilingual\b|hindi\s*(?:and|&|\+)\s*english/i.test(lower)) {
    language = 'Bilingual (Hindi + English)';
  } else if (/\bhindi\b|हिंदी|हिन्दी/i.test(lower)) {
    language = 'Hindi';
  }

  // Extract category
  let category = fallback.category ?? 'Current Affairs';
  if (/\bsports?\b|cricket|olympics|खेल/i.test(lower)) {
    category = 'Sports';
  } else if (/\beconomy|banking|rbi|sebi|finance|अर्थव्यवस्था/i.test(lower)) {
    category = 'Economy & Banking';
  } else if (/\bscience|tech|isro|space|ai\b|विज्ञान/i.test(lower)) {
    category = 'Science & Technology';
  } else if (/\binternational|world|un\b|imf|अंतर्राष्ट्रीय/i.test(lower)) {
    category = 'International Affairs';
  } else if (/\bnational|india|pib|government|राष्ट्रीय/i.test(lower)) {
    category = 'National Affairs';
  }

  // Extract date
  let quizDate = fallback.quizDate ?? todayIso;
  const isoMatch = prompt.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    quizDate = isoMatch[1];
  } else if (/\byesterday\b|कल/i.test(lower)) {
    const d = new Date(`${todayIso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    quizDate = d.toISOString().slice(0, 10);
  }

  // Extract aspect ratio
  let aspectRatio: AspectRatio = fallback.aspectRatio ?? '9:16';
  if (/16\s*:\s*9|landscape|youtube\s+video|horizontal/i.test(lower)) {
    aspectRatio = '16:9';
  } else if (/1\s*:\s*1|square|instagram\s+post/i.test(lower)) {
    aspectRatio = '1:1';
  } else if (/9\s*:\s*16|shorts|reels|vertical/i.test(lower)) {
    aspectRatio = '9:16';
  }

  // Extract countdown seconds
  let countdownDuration = fallback.countdownDuration ?? 10;
  const timerMatch = lower.match(/(\d{1,2})\s*(?:-|\s)?(?:sec|second|seconds|सेकंड)/i);
  if (timerMatch) {
    const secs = parseInt(timerMatch[1], 10);
    if (secs >= 3 && secs <= 30) {
      countdownDuration = secs;
    }
  }

  const pageTitle =
    fallback.pageTitle ??
    (language === 'English' ? `${category} Quiz` : 'Current Affairs Quiz');

  return {
    questionCount,
    language,
    category,
    quizDate,
    aspectRatio,
    countdownDuration,
    pageTitle,
  };
}

function normalizeTextForDedup(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface NormalizeOptions {
  isManual?: boolean;
  defaultCategory?: string;
  defaultQuizDate?: string;
}

export function validateAndNormalizeQuestions(
  rawList: unknown[],
  maxCount?: number,
  options: NormalizeOptions = {},
): QuizQuestionData[] {
  const seen = new Set<string>();
  const valid: QuizQuestionData[] = [];
  const validAnswers = new Set<OptionKey>(['A', 'B', 'C', 'D']);

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawQuestion = obj.question ?? obj.question_text ?? obj.q;
    const questionText = typeof rawQuestion === 'string' ? rawQuestion.trim() : '';
    if (!questionText) continue;

    const dedupKey = normalizeTextForDedup(questionText);
    if (seen.has(dedupKey)) continue;

    let optA = '';
    let optB = '';
    let optC = '';
    let optD = '';

    if (Array.isArray(obj.options) && obj.options.length >= 4) {
      optA = String(obj.options[0] ?? '').trim();
      optB = String(obj.options[1] ?? '').trim();
      optC = String(obj.options[2] ?? '').trim();
      optD = String(obj.options[3] ?? '').trim();
    } else {
      const rawOptions = (obj.options && typeof obj.options === 'object'
        ? obj.options
        : {}) as Record<string, unknown>;

      optA = String(rawOptions.A ?? rawOptions.a ?? obj.option_a ?? obj.A ?? '').trim();
      optB = String(rawOptions.B ?? rawOptions.b ?? obj.option_b ?? obj.B ?? '').trim();
      optC = String(rawOptions.C ?? rawOptions.c ?? obj.option_c ?? obj.C ?? '').trim();
      optD = String(rawOptions.D ?? rawOptions.d ?? obj.option_d ?? obj.D ?? '').trim();
    }

    if (!optA || !optB || !optC || !optD) continue;

    const rawAnswerStr = String(
      obj.correct_answer ?? obj.correct_option ?? obj.answer ?? obj.ans ?? '',
    )
      .trim()
      .replace(/^[(\s]+|[)\s.]+$/g, '')
      .toUpperCase();
    const firstLetter = rawAnswerStr.charAt(0) as OptionKey;
    const correctAnswer: OptionKey = validAnswers.has(firstLetter) ? firstLetter : 'A';
    const hasInvalidAnswer = !validAnswers.has(firstLetter);

    const sourceUrl = typeof obj.source_url === 'string' ? obj.source_url.trim() : '';
    const hasSource = /^https?:\/\//i.test(sourceUrl);
    const rawVerif = obj.verification_status;
    const verificationStatus = options.isManual
      ? hasInvalidAnswer
        ? 'uncertain'
        : 'edited'
      : hasInvalidAnswer || !hasSource || rawVerif === 'uncertain'
        ? 'uncertain'
        : rawVerif === 'edited'
          ? 'edited'
          : 'verified';

    const rawExpl = obj.explanation ?? obj.exp ?? obj.detail;
    seen.add(dedupKey);
    valid.push({
      question_number: valid.length + 1,
      question: questionText,
      options: { A: optA, B: optB, C: optC, D: optD },
      correct_answer: correctAnswer,
      explanation: typeof rawExpl === 'string' && rawExpl.trim()
        ? rawExpl.trim()
        : options.isManual
          ? 'Submitted manually.'
          : 'Verified from current affairs reporting.',
      category: typeof obj.category === 'string' && obj.category.trim()
        ? obj.category.trim()
        : options.defaultCategory || 'Current Affairs',
      source_url: hasSource ? sourceUrl : 'https://pib.gov.in',
      published_date: typeof obj.published_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.published_date)
        ? obj.published_date
        : options.defaultQuizDate || new Date().toISOString().slice(0, 10),
      verification_status: verificationStatus,
      verification_note:
        typeof obj.verification_note === 'string'
          ? obj.verification_note
          : hasInvalidAnswer
            ? 'Correct option defaulted; please review.'
            : !options.isManual && !hasSource
              ? 'Source URL missing; please verify.'
              : undefined,
    });

    if (maxCount && valid.length >= maxCount) break;
  }

  return valid;
}

export interface ManualMcqParseResult {
  questions: QuizQuestionData[];
  errors: string[];
  format: 'json' | 'text' | 'empty';
}

export function parseManualMcqInput(
  rawText: string,
  defaults: { category?: string; quizDate?: string } = {},
): ManualMcqParseResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { questions: [], errors: [], format: 'empty' };
  }

  // Strip optional markdown code fences
  const unfenced = trimmed
    .replace(/^```(?:json|text|mcq)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  // Try JSON parsing first when it looks like JSON
  if (unfenced.startsWith('[') || unfenced.startsWith('{')) {
    try {
      const parsed = JSON.parse(unfenced) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object'
          ? Array.isArray((parsed as Record<string, unknown>).questions)
            ? ((parsed as Record<string, unknown>).questions as unknown[])
            : Array.isArray((parsed as Record<string, unknown>).mcqs)
              ? ((parsed as Record<string, unknown>).mcqs as unknown[])
              : [parsed]
          : [];

      const normalized = validateAndNormalizeQuestions(list, 50, {
        isManual: true,
        defaultCategory: defaults.category,
        defaultQuizDate: defaults.quizDate,
      });

      if (normalized.length === 0) {
        return {
          questions: [],
          errors: [
            'JSON parsed, but no valid MCQs found. Each item needs question, options A–D, and correct_answer (A/B/C/D).',
          ],
          format: 'json',
        };
      }
      return { questions: normalized, errors: [], format: 'json' };
    } catch (err) {
      return {
        questions: [],
        errors: [
          `Invalid JSON syntax: ${err instanceof Error ? err.message : 'Unable to parse JSON.'}`,
        ],
        format: 'json',
      };
    }
  }

  // Parse structured plain-text MCQs
  const lines = unfenced.split(/\r?\n/);
  const blocks: Array<{
    questionLines: string[];
    options: Partial<Record<OptionKey, string>>;
    answer?: string;
    explanation?: string;
    category?: string;
    source_url?: string;
  }> = [];

  let current: (typeof blocks)[number] | null = null;
  const questionStartRe = /^\s*(?:Q(?:uestion)?\s*\d+|प्रश्न\s*\d+|\d+)\s*[.):\-]\s*(.+)$/i;
  const optionRe = /^\s*\(?([A-Da-d])\s*[.):\-]\s*(.+)$/;
  const answerRe = /^\s*(?:Correct\s*Answer|Correct\s*Option|Correct|Answer|Ans|सही\s*उत्तर|उत्तर)\s*[:=\-]\s*(.+)$/i;
  const explanationRe = /^\s*(?:Explanation|Exp|Detail|व्याख्या)\s*[:=\-]\s*(.+)$/i;
  const categoryRe = /^\s*(?:Category|Subject|विषय)\s*[:=\-]\s*(.+)$/i;
  const sourceRe = /^\s*(?:Source|URL|स्रोत)\s*[:=\-]\s*(https?:\/\/\S+)$/i;

  const pushCurrent = () => {
    if (current && current.questionLines.length > 0) {
      blocks.push(current);
    }
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (current && current.options.A && current.options.B && current.options.C && current.options.D) {
        pushCurrent();
      }
      continue;
    }

    const qMatch = line.match(questionStartRe);
    if (qMatch && (!current || Object.keys(current.options).length >= 4 || current.answer)) {
      pushCurrent();
      current = {
        questionLines: [qMatch[1].trim()],
        options: {},
      };
      continue;
    }

    const ansMatch = line.match(answerRe);
    if (ansMatch && current) {
      const ansLetter = ansMatch[1].trim().match(/\(?([A-Da-d])\)?/);
      if (ansLetter) {
        current.answer = ansLetter[1].toUpperCase();
      }
      continue;
    }

    const expMatch = line.match(explanationRe);
    if (expMatch && current) {
      current.explanation = expMatch[1].trim();
      continue;
    }

    const catMatch = line.match(categoryRe);
    if (catMatch && current) {
      current.category = catMatch[1].trim();
      continue;
    }

    const srcMatch = line.match(sourceRe);
    if (srcMatch && current) {
      current.source_url = srcMatch[1].trim();
      continue;
    }

    const optMatch = line.match(optionRe);
    if (optMatch && current) {
      const key = optMatch[1].toUpperCase() as OptionKey;
      current.options[key] = optMatch[2].trim();
      continue;
    }

    // Fallback: start new question block if none open, or append continuation line
    if (!current) {
      current = {
        questionLines: [qMatch ? qMatch[1].trim() : line],
        options: {},
      };
    } else if (Object.keys(current.options).length === 0) {
      current.questionLines.push(line);
    }
  }
  pushCurrent();

  const rawObjects = blocks.map((b) => ({
    question: b.questionLines.join(' ').trim(),
    options: {
      A: b.options.A ?? '',
      B: b.options.B ?? '',
      C: b.options.C ?? '',
      D: b.options.D ?? '',
    },
    correct_answer: b.answer ?? 'A',
    explanation: b.explanation,
    category: b.category,
    source_url: b.source_url,
  }));

  const normalized = validateAndNormalizeQuestions(rawObjects, 50, {
    isManual: true,
    defaultCategory: defaults.category,
    defaultQuizDate: defaults.quizDate,
  });

  if (normalized.length === 0) {
    return {
      questions: [],
      errors: [
        'No valid MCQs detected. Use JSON array or lines like "Q1. Question?", "A) ...", "B) ...", "C) ...", "D) ...", "Answer: B".',
      ],
      format: 'text',
    };
  }

  return { questions: normalized, errors: [], format: 'text' };
}

function escapeCsvCell(val: string): string {
  const safe = val.replace(/"/g, '""');
  return `"${safe}"`;
}

export function formatQuizCsv(questions: QuizQuestionData[]): string {
  const header = [
    'Q.No',
    'Question',
    'Option A',
    'Option B',
    'Option C',
    'Option D',
    'Correct Answer',
    'Correct Option Text',
    'Explanation',
    'Category',
    'Published Date',
    'Source URL',
    'Verification Status',
  ].join(',');

  const rows = questions.map((q) => {
    const correctText = q.options[q.correct_answer] ?? '';
    return [
      String(q.question_number),
      escapeCsvCell(q.question),
      escapeCsvCell(q.options.A),
      escapeCsvCell(q.options.B),
      escapeCsvCell(q.options.C),
      escapeCsvCell(q.options.D),
      escapeCsvCell(q.correct_answer),
      escapeCsvCell(correctText),
      escapeCsvCell(q.explanation),
      escapeCsvCell(q.category),
      escapeCsvCell(q.published_date),
      escapeCsvCell(q.source_url),
      escapeCsvCell(q.verification_status ?? 'verified'),
    ].join(',');
  });

  return [header, ...rows].join('\n');
}
