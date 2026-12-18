import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { renderQuizHtml } from '../shared/templateEngine.ts';
import { ASPECT_RATIO_DIMENSIONS, type AspectRatio, type QuizQuestionData } from '../shared/types.ts';

function resolveChromiumExecutable(): string {
  const candidates = [
    process.env.CHROMIUM_PATH?.trim(),
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    'Headless Chromium executable was not found for slide rendering. Set CHROMIUM_PATH if installed in a custom location.',
  );
}

class CdpSession {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (val: unknown) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }
  >();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          id?: number;
          result?: unknown;
          error?: { message?: string };
        };
        if (typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) {
            entry.reject(new Error(msg.error.message || 'CDP command failed'));
          } else {
            entry.resolve(msg.result);
          }
        }
      } catch {
        // Ignore malformed CDP message
      }
    });

    this.ws.addEventListener('close', () => {
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('CDP WebSocket closed unexpectedly'));
        this.pending.delete(id);
      }
    });
  }

  static async connect(wsUrl: string): Promise<CdpSession> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out connecting to Chromium CDP.')), 15_000);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('Failed to open Chromium CDP WebSocket.'));
      });
    });
    return new CdpSession(ws);
  }

  send<T = unknown>(method: string, params?: Record<string, unknown>, timeoutMs = 30_000): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout waiting for ${method}`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (val: unknown) => void,
        reject,
        timer,
      });

      this.ws.send(JSON.stringify({ id, method, ...(params ? { params } : {}) }));
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // Ignore close error
    }
  }
}

async function launchChromiumCdp(): Promise<{ session: CdpSession; closeBrowser: () => Promise<void> }> {
  const executablePath = resolveChromiumExecutable();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-cdp-'));

  const child = spawn(
    executablePath,
    [
      '--headless',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--hide-scrollbars',
      '--mute-audio',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  let session: CdpSession | null = null;
  const closeBrowser = async () => {
    session?.close();
    try {
      if (!child.killed) {
        child.kill('SIGKILL');
      }
    } catch {
      // Ignore kill error
    }
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Ignore temp cleanup error
    }
  };

  try {
    const browserWsUrl = await new Promise<string>((resolve, reject) => {
      let stderrBuf = '';
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for headless Chromium to start. ${stderrBuf.slice(-400)}`));
      }, 20_000);

      child.stderr.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
        const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });

      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });

      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Headless Chromium exited early (code ${code}): ${stderrBuf.slice(-400)}`));
      });
    });

    const parsed = new URL(browserWsUrl);
    const listUrl = `http://${parsed.host}/json/list`;
    let pageWsUrl: string | undefined;

    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const res = await fetch(listUrl);
        if (res.ok) {
          const targets = (await res.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
          const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
          if (pageTarget?.webSocketDebuggerUrl) {
            pageWsUrl = pageTarget.webSocketDebuggerUrl;
            break;
          }
        }
      } catch {
        // Retry briefly until CDP HTTP endpoint is ready
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    if (!pageWsUrl) {
      const created = await fetch(`http://${parsed.host}/json/new?about:blank`, { method: 'PUT' });
      if (created.ok) {
        const target = (await created.json()) as { webSocketDebuggerUrl?: string };
        pageWsUrl = target.webSocketDebuggerUrl;
      }
    }

    if (!pageWsUrl) {
      throw new Error('Could not discover Chromium CDP page target.');
    }

    session = await CdpSession.connect(pageWsUrl);
    return { session, closeBrowser };
  } catch (err) {
    await closeBrowser();
    throw err;
  }
}

export interface HtmlPngJob {
  html: string;
  outputPath: string;
  afterLoadExpression?: string;
}

export async function renderHtmlPagesToPngs(opts: {
  width: number;
  height: number;
  omitBackground?: boolean;
  pages: HtmlPngJob[];
  onEachDone?: (index: number) => Promise<void>;
}): Promise<void> {
  if (opts.pages.length === 0) return;

  const { session, closeBrowser } = await launchChromiumCdp();
  try {
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: opts.width,
      height: opts.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    if (opts.omitBackground) {
      await session.send('Emulation.setDefaultBackgroundColorOverride', {
        color: { r: 0, g: 0, b: 0, a: 0 },
      });
    }

    const treeRes = await session.send<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree');
    const frameId = treeRes.frameTree.frame.id;

    for (let idx = 0; idx < opts.pages.length; idx++) {
      const item = opts.pages[idx];
      await session.send('Page.setDocumentContent', { frameId, html: item.html });

      if (item.afterLoadExpression) {
        await session.send('Runtime.evaluate', {
          expression: item.afterLoadExpression,
          awaitPromise: true,
          returnByValue: true,
        });
      }

      const shot = await session.send<{ data: string }>('Page.captureScreenshot', {
        format: 'png',
      });
      fs.writeFileSync(item.outputPath, Buffer.from(shot.data, 'base64'));
      if (opts.onEachDone) {
        await opts.onEachDone(idx);
      }
    }
  } finally {
    await closeBrowser();
  }
}

export interface RenderImagesInput {
  outputDir: string;
  htmlCode: string;
  cssCode: string;
  questions: QuizQuestionData[];
  pageTitle: string;
  quizDate: string;
  quizCategory: string;
  aspectRatio: AspectRatio;
  showAnswerBadge?: boolean;
  skipExisting?: boolean;
  onItemDone?: (completedImages: number, totalImages: number, questionNumber: number) => Promise<void>;
  onQuestionDone?: (item: RenderedImagePaths) => Promise<void>;
}

export interface RenderedImagePaths {
  questionNumber: number;
  unmarkedPath: string;
  markedPath: string;
}

export async function renderQuizImages(input: RenderImagesInput): Promise<RenderedImagePaths[]> {
  fs.mkdirSync(input.outputDir, { recursive: true });
  const dims = ASPECT_RATIO_DIMENSIONS[input.aspectRatio];
  const totalImages = input.questions.length * 2;
  let completedImages = 0;

  const scaleScript = `(async () => {
    if (document.readyState === 'loading') {
      await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
    }
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
    const container = document.querySelector('.quiz-container');
    if (!container) return;
    const maxAllowedH = ${dims.height} * 0.90;
    const maxAllowedW = ${dims.width} * 0.94;
    const rect = container.getBoundingClientRect();
    if (rect.height > maxAllowedH || rect.width > maxAllowedW) {
      const currentTransform = getComputedStyle(container).transform;
      let currentScale = 1;
      if (currentTransform && currentTransform !== 'none') {
        const match = currentTransform.match(/matrix\\(([^,]+)/);
        if (match) currentScale = parseFloat(match[1]) || 1;
      }
      const ratioH = maxAllowedH / rect.height;
      const ratioW = maxAllowedW / rect.width;
      const adjust = Math.min(ratioH, ratioW, 1);
      container.style.transform = 'scale(' + (currentScale * adjust).toFixed(3) + ')';
    }
  })()`;

  const results: RenderedImagePaths[] = [];
  const pendingPages: Array<HtmlPngJob & { question: QuizQuestionData; isSecond: boolean; item: RenderedImagePaths }> = [];

  for (const q of input.questions) {
    const qPad = String(q.question_number).padStart(2, '0');
    const unmarkedPath = path.join(input.outputDir, `Q${qPad}_unmarked.png`);
    const markedPath = path.join(input.outputDir, `Q${qPad}_marked.png`);
    const item: RenderedImagePaths = {
      questionNumber: q.question_number,
      unmarkedPath,
      markedPath,
    };

    if (
      input.skipExisting &&
      fs.existsSync(unmarkedPath) &&
      fs.statSync(unmarkedPath).size > 500 &&
      fs.existsSync(markedPath) &&
      fs.statSync(markedPath).size > 500
    ) {
      completedImages += 2;
      results.push(item);
      if (input.onItemDone) {
        await input.onItemDone(completedImages, totalImages, q.question_number);
      }
      if (input.onQuestionDone) {
        await input.onQuestionDone(item);
      }
      continue;
    }

    for (const mode of ['unmarked', 'marked'] as const) {
      const html = renderQuizHtml({
        htmlCode: input.htmlCode,
        cssCode: input.cssCode,
        question: q,
        totalQuestions: input.questions.length,
        pageTitle: input.pageTitle,
        quizDate: input.quizDate,
        quizCategory: input.quizCategory,
        mode,
        showAnswerBadge: input.showAnswerBadge ?? true,
        aspectRatio: input.aspectRatio,
        scaleForRender: true,
      });
      pendingPages.push({
        html,
        outputPath: mode === 'unmarked' ? unmarkedPath : markedPath,
        afterLoadExpression: scaleScript,
        question: q,
        isSecond: mode === 'marked',
        item,
      });
    }
  }

  await renderHtmlPagesToPngs({
    width: dims.width,
    height: dims.height,
    pages: pendingPages,
    onEachDone: async (idx) => {
      const entry = pendingPages[idx];
      completedImages += 1;
      if (input.onItemDone) {
        await input.onItemDone(completedImages, totalImages, entry.question.question_number);
      }
      if (entry.isSecond) {
        results.push(entry.item);
        if (input.onQuestionDone) {
          await input.onQuestionDone(entry.item);
        }
      }
    },
  });

  return results;
}
