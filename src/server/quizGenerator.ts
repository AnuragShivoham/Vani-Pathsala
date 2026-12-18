import { createGeminiAi, withRetry } from './geminiClient.ts';
import { validateAndNormalizeQuestions } from '../shared/quizValidation.ts';
import type { QuizQuestionData } from '../shared/types.ts';

export interface ResearchAndGenerateInput {
  prompt: string;
  quizDate: string;
  language: string;
  category: string;
  questionCount: number;
  apiKey?: string;
  onProgress?: (stage: 'researching' | 'generating_mcqs' | 'verifying_answers', detail: string) => Promise<void>;
  onNetworkState?: (paused: boolean, detail: string) => Promise<void>;
}

export interface ResearchResult {
  questions: QuizQuestionData[];
  groundedSources: Array<{ url: string; title?: string }>;
}

export async function researchAndGenerateQuiz(input: ResearchAndGenerateInput): Promise<ResearchResult> {
  const effectiveKey = input.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (!effectiveKey) {
    throw new Error('GEMINI_API_KEY is missing. Add your own key in API Keys or configure it in Settings > Secrets.');
  }
  const ai = createGeminiAi(effectiveKey);

  // Stage 1: Grounded Current Affairs Research via Google Search
  if (input.onProgress) {
    await input.onProgress('researching', `Searching official current affairs sources for ${input.quizDate}...`);
  }

  const researchPrompt = `You are a meticulous current-affairs research analyst for competitive exam quizzes.
User request: "${input.prompt}"
Target date: ${input.quizDate}
Category focus: ${input.category}
Required distinct events/facts: at least ${input.questionCount}

Search reliable and authoritative sources such as PIB (pib.gov.in), RBI (rbi.org.in), SEBI, Government of India Ministries, ISRO, Election Commission of India, UN, World Bank, IMF, official sports federations, and reputable news agencies (PTI, ANI, The Hindu, Indian Express, Reuters, BBC).

Find the ${input.questionCount} most important, verifiable recent current affairs events relevant to ${input.quizDate} and category "${input.category}".
For each event, list:
1. Exact verified fact, figures, dates, and entities involved.
2. Why it matters.
3. Exact source URL and publication date (YYYY-MM-DD).
Do NOT invent or speculate on any event or number. Only include facts confirmed in search results.`;

  const researchInteraction = await withRetry(
    () =>
      ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: researchPrompt,
        tools: [{ type: 'google_search' }],
        generation_config: { thinking_level: 'medium' },
        store: false,
      }),
    {
      attempts: 3,
      onRetryWait: async (delayMs) => {
        if (input.onProgress) {
          await input.onProgress(
            'researching',
            `Rate limit pause (${Math.ceil(delayMs / 1000)}s) before resuming search...`,
          );
        }
      },
      onNetworkPause: async () => {
        if (input.onNetworkState) {
          await input.onNetworkState(
            true,
            'Internet connection lost during research — paused. Auto-resuming when reconnected...',
          );
        }
      },
      onNetworkResume: async () => {
        if (input.onNetworkState) {
          await input.onNetworkState(false, 'Connection restored — resuming current affairs search...');
        }
      },
      fallbackFn: () =>
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: researchPrompt,
          tools: [{ type: 'google_search' }],
          store: false,
        }),
    },
  );

  const researchSummary = researchInteraction.output_text ?? '';
  const groundedSources: Array<{ url: string; title?: string }> = [];
  const seenUrls = new Set<string>();

  for (const step of researchInteraction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && !seenUrls.has(ann.url)) {
              seenUrls.add(ann.url);
              groundedSources.push({ url: ann.url, title: ann.title });
            }
          }
        }
      }
    }
  }

  // Brief pacing between research and MCQ calls to avoid RPM burst
  await new Promise((resolve) => setTimeout(resolve, 1500));

  // Stage 2: Structured MCQ Generation
  if (input.onProgress) {
    await input.onProgress(
      'generating_mcqs',
      `Generating ${input.questionCount} verified MCQs in ${input.language}...`,
    );
  }

  const sourcesListText = groundedSources
    .map((s, idx) => `[${idx + 1}] ${s.title ?? 'Source'}: ${s.url}`)
    .join('\n');

  const mcqPrompt = `Convert the following verified current affairs research into EXACTLY ${input.questionCount} high-quality 4-option MCQs.

Language requirement: ${input.language}
- If Language is "Hindi": write question, all 4 options (A, B, C, D), and explanation in natural, crisp Hindi (Devanagari script), keeping proper nouns/acronyms clear.
- If Language is "English": write everything in clear English.
- If Language is "Bilingual (Hindi + English)": write question and options in Hindi followed by concise English terms where helpful.

Category: ${input.category}
Target Date: ${input.quizDate}

Research Findings:
${researchSummary}

Grounded Citation URLs:
${sourcesListText || 'Use verified official source URLs from the research.'}

Rules:
1. Generate EXACTLY ${input.questionCount} distinct, non-duplicate questions.
2. Each question MUST have 4 plausible options (A, B, C, D) and EXACTLY one unambiguously correct answer ("A", "B", "C", or "D").
3. Attach the real source_url (preferring the grounded citation URLs above) and published_date (YYYY-MM-DD).
4. If any fact feels uncertain or lacks clear verification, mark verification_status as "uncertain" and explain why in verification_note; otherwise mark "verified".
5. Never invent events.`;

  const mcqResponseFormat = {
    type: 'text' as const,
    mime_type: 'application/json',
    schema: {
      type: 'object',
      properties: {
        questions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              question_number: { type: 'integer' },
              question: { type: 'string' },
              options: {
                type: 'object',
                properties: {
                  A: { type: 'string' },
                  B: { type: 'string' },
                  C: { type: 'string' },
                  D: { type: 'string' },
                },
                required: ['A', 'B', 'C', 'D'],
              },
              correct_answer: { type: 'string', enum: ['A', 'B', 'C', 'D'] },
              explanation: { type: 'string' },
              category: { type: 'string' },
              source_url: { type: 'string' },
              published_date: { type: 'string' },
              verification_status: { type: 'string', enum: ['verified', 'uncertain'] },
              verification_note: { type: 'string' },
            },
            required: [
              'question_number',
              'question',
              'options',
              'correct_answer',
              'explanation',
              'category',
              'source_url',
              'published_date',
            ],
          },
        },
      },
      required: ['questions'],
    },
  };

  const mcqInteraction = await withRetry(
    () =>
      ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: mcqPrompt,
        generation_config: { thinking_level: 'low' },
        store: false,
        response_format: mcqResponseFormat,
      }),
    {
      attempts: 3,
      onRetryWait: async (delayMs) => {
        if (input.onProgress) {
          await input.onProgress(
            'generating_mcqs',
            `Rate limit pause (${Math.ceil(delayMs / 1000)}s) before generating MCQs...`,
          );
        }
      },
      onNetworkPause: async () => {
        if (input.onNetworkState) {
          await input.onNetworkState(
            true,
            'Internet connection lost during MCQ generation — paused. Auto-resuming when reconnected...',
          );
        }
      },
      onNetworkResume: async () => {
        if (input.onNetworkState) {
          await input.onNetworkState(false, 'Connection restored — resuming MCQ generation...');
        }
      },
      fallbackFn: () =>
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: mcqPrompt,
          store: false,
          response_format: mcqResponseFormat,
        }),
    },
  );

  if (input.onProgress) {
    await input.onProgress('verifying_answers', 'Fact-checking answers, source URLs, and deduplicating...');
  }

  const rawText = mcqInteraction.output_text?.trim() || '{"questions":[]}';
  const cleanedText = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const firstBrace = cleanedText.indexOf('{');
  const lastBrace = cleanedText.lastIndexOf('}');
  const jsonText =
    firstBrace !== -1 && lastBrace > firstBrace
      ? cleanedText.slice(firstBrace, lastBrace + 1)
      : cleanedText;
  const parsed = JSON.parse(jsonText) as { questions?: unknown[] };
  const normalized = validateAndNormalizeQuestions(parsed.questions ?? [], input.questionCount);

  if (normalized.length === 0) {
    throw new Error('Failed to generate valid MCQ questions from research output.');
  }

  return {
    questions: normalized,
    groundedSources,
  };
}
