import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  ASPECT_RATIO_DIMENSIONS,
  type AspectRatio,
  type ChunkTransition,
  type QuizQuestionData,
  type VideoSettingsData,
} from '../shared/types.ts';
import { escapeHtml } from '../shared/templateEngine.ts';
import { renderHtmlPagesToPngs, type HtmlPngJob } from './imageRenderer.ts';

const execFileAsync = promisify(execFile);
const FFMPEG_EXEC_OPTS = { maxBuffer: 32 * 1024 * 1024 };

export interface RenderVideoInput {
  workDir: string;
  outputVideoPath: string;
  questions: Array<{
    data: QuizQuestionData;
    unmarkedPath: string;
    markedPath: string;
    audioPath?: string | null;
    audioDurationSec: number;
  }>;
  aspectRatio: AspectRatio;
  settings: VideoSettingsData;
  customBgmPath?: string | null;
  onProgress?: (
    stage: 'creating_countdown' | 'combining_video' | 'final_export',
    percent: number,
    detail: string,
  ) => Promise<void>;
}

async function renderCountdownOverlayFrames(
  framesDir: string,
  dims: { width: number; height: number },
  settings: VideoSettingsData,
): Promise<string[]> {
  fs.mkdirSync(framesDir, { recursive: true });
  const paths: string[] = [];
  const jobs: HtmlPngJob[] = [];
  const total = Math.max(3, Math.min(30, settings.countdownDuration || 10));
  const sizePx = settings.timerSize === 'lg' ? 148 : settings.timerSize === 'sm' ? 96 : 122;

  let positionCss = 'top: 56px; right: 48px;';
  if (settings.timerPosition === 'bottom-center') {
    positionCss = 'bottom: 64px; left: 50%; transform: translateX(-50%);';
  } else if (settings.timerPosition === 'above-options') {
    positionCss = 'top: 46%; left: 50%; transform: translate(-50%, -50%);';
  }

  for (let sec = total; sec >= 1; sec--) {
    const pct = sec / total;
    const radius = 44;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - pct);

    const timerMarkup =
      settings.timerStyle === 'linear'
        ? `
          <div style="
            background: ${settings.timerBgColor};
            border: 3px solid ${settings.timerColor};
            border-radius: 18px;
            padding: 14px 24px;
            min-width: ${Math.round(dims.width * 0.48)}px;
            box-shadow: 0 12px 30px rgba(0,0,0,0.45);
            display: flex;
            flex-direction: column;
            gap: 10px;
          ">
            <div style="display:flex; justify-content:space-between; align-items:center; color:#ffffff; font-family:'JetBrains Mono', Arial, sans-serif; font-weight:800; font-size:26px;">
              <span>TIME LEFT</span>
              <span style="color:${settings.timerColor};">${sec}s</span>
            </div>
            <div style="width:100%; height:14px; background:rgba(255,255,255,0.16); border-radius:999px; overflow:hidden;">
              <div style="width:${(pct * 100).toFixed(1)}%; height:100%; background:${settings.timerColor}; border-radius:999px;"></div>
            </div>
          </div>
        `
        : `
          <div style="
            width: ${sizePx}px;
            height: ${sizePx}px;
            border-radius: 50%;
            background: ${settings.timerBgColor};
            box-shadow: 0 12px 32px rgba(0,0,0,0.45);
            display: flex;
            align-items: center;
            justify-content: center;
            position: relative;
          ">
            <svg width="${sizePx}" height="${sizePx}" viewBox="0 0 100 100" style="transform: rotate(-90deg);">
              <circle cx="50" cy="50" r="${radius}" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="8" />
              <circle cx="50" cy="50" r="${radius}" fill="none" stroke="${settings.timerColor}" stroke-width="8"
                stroke-linecap="round"
                stroke-dasharray="${circumference.toFixed(2)}"
                stroke-dashoffset="${dashOffset.toFixed(2)}" />
            </svg>
            <span style="
              position: absolute;
              color: #ffffff;
              font-family: 'JetBrains Mono', Arial, sans-serif;
              font-weight: 800;
              font-size: ${Math.round(sizePx * 0.36)}px;
            ">${sec}</span>
          </div>
        `;

    const html = `<!DOCTYPE html>
    <html><body style="margin:0; width:${dims.width}px; height:${dims.height}px; background:transparent; position:relative; overflow:hidden;">
      <div style="position:absolute; ${positionCss}">
        ${timerMarkup}
      </div>
    </body></html>`;

    const filePath = path.join(framesDir, `timer_${String(sec).padStart(2, '0')}.png`);
    paths.push(filePath);
    jobs.push({ html, outputPath: filePath });
  }

  await renderHtmlPagesToPngs({
    width: dims.width,
    height: dims.height,
    omitBackground: true,
    pages: jobs,
  });

  return paths;
}

async function renderEndingScreen(
  outputPath: string,
  dims: { width: number; height: number },
  settings: VideoSettingsData,
  questions: QuizQuestionData[],
): Promise<void> {
  const answerItems = questions
    .slice(0, 20)
    .map(
      (q) => `
      <div style="display:flex; justify-content:space-between; align-items:center; background:rgba(255,255,255,0.07); border:1px solid rgba(255,255,255,0.12); border-radius:12px; padding:12px 18px; font-size:24px;">
        <span style="color:#d0d9ed; font-weight:700;">Q${String(q.question_number).padStart(2, '0')}</span>
        <span style="color:#ffcc39; font-weight:800;">${escapeHtml(q.correct_answer)}</span>
      </div>
    `,
    )
    .join('');

  const html = `<!DOCTYPE html>
  <html lang="hi">
  <body style="margin:0; width:${dims.width}px; height:${dims.height}px; background:#071b43; color:#ffffff; font-family:Arial,'Noto Sans Devanagari',sans-serif; display:flex; align-items:center; justify-content:center; padding:64px;">
    <div style="width:100%; max-width:900px; display:flex; flex-direction:column; gap:28px; text-align:center;">
      <div style="background:#ffcc39; color:#17264a; border-radius:20px; padding:24px; font-size:40px; font-weight:800;">
        Quiz Completed · ${escapeHtml(settings.channelName || 'Current Affairs Daily')}
      </div>
      <div style="font-size:28px; color:#d0d9ed;">
        Total Questions: ${questions.length} · Answer Key Summary
      </div>
      <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:14px;">
        ${answerItems}
      </div>
    </div>
  </body>
  </html>`;

  await renderHtmlPagesToPngs({
    width: dims.width,
    height: dims.height,
    pages: [{ html, outputPath }],
  });
}

async function generateTickAudio(tickPath: string): Promise<void> {
  // Subtle clean 1-second soft metronome tick at 880Hz for 60ms followed by silence
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=880:duration=0.055',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=stereo:d=1',
      '-filter_complex',
      '[0:a]volume=0.14,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[t];[t][1:a]amix=inputs=2:duration=longest[out]',
      '-map',
      '[out]',
      '-t',
      '1',
      '-c:a',
      'pcm_s16le',
      tickPath,
    ],
    FFMPEG_EXEC_OPTS,
  );
}

async function generateRevealChime(chimePath: string, durationSec: number): Promise<void> {
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=1046.5:duration=0.18',
      '-f',
      'lavfi',
      '-i',
      `anullsrc=r=44100:cl=stereo:d=${durationSec}`,
      '-filter_complex',
      '[0:a]volume=0.18,afade=t=out:st=0.05:d=0.13,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[c];[c][1:a]amix=inputs=2:duration=longest[out]',
      '-map',
      '[out]',
      '-t',
      String(durationSec),
      '-c:a',
      'pcm_s16le',
      chimePath,
    ],
    FFMPEG_EXEC_OPTS,
  );
}

async function generateAmbientBgm(bgmPath: string): Promise<void> {
  // Soft warm ambient drone loop (6s seamless pad) synthesized with FFmpeg
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=220:duration=6',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=277.18:duration=6',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=329.63:duration=6',
      '-filter_complex',
      '[0:a][1:a][2:a]amix=inputs=3:normalize=0,volume=0.09,lowpass=f=700,afade=t=in:st=0:d=0.6,afade=t=out:st=5.4:d=0.6,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo',
      '-c:a',
      'pcm_s16le',
      bgmPath,
    ],
    FFMPEG_EXEC_OPTS,
  );
}

async function probeExactAudioDuration(audioPath: string, fallbackSec: number): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', audioPath],
      FFMPEG_EXEC_OPTS,
    );
    const val = parseFloat(stdout.trim());
    if (Number.isFinite(val) && val > 0.2) {
      return val;
    }
  } catch {
    // Use fallback duration if ffprobe cannot inspect format duration
  }
  return Math.max(0.5, fallbackSec || 2.0);
}

export async function probeStreamInfo(videoPath: string): Promise<{
  durationSec: number;
  videoDurationSec: number;
  audioDurationSec: number;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number;
  height: number;
}> {
  if (!fs.existsSync(videoPath)) {
    throw new Error('Output MP4 file does not exist.');
  }
  const stat = fs.statSync(videoPath);
  if (stat.size < 1024) {
    throw new Error('Output MP4 file is empty or corrupt.');
  }

  const { stdout } = await execFileAsync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,width,height,duration:format=duration',
      '-of',
      'json',
      videoPath,
    ],
    FFMPEG_EXEC_OPTS,
  );

  const parsed = JSON.parse(stdout) as {
    streams?: Array<{ codec_type?: string; width?: number; height?: number; duration?: string }>;
    format?: { duration?: string };
  };

  const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
  const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
  const formatDur = parseFloat(parsed.format?.duration ?? '0');
  const videoDur = parseFloat(videoStream?.duration ?? '0');
  const audioDur = parseFloat(audioStream?.duration ?? '0');

  const durationSec = Number.isFinite(formatDur) && formatDur > 0 ? formatDur : videoDur;
  const videoDurationSec = Number.isFinite(videoDur) && videoDur > 0 ? videoDur : durationSec;
  const audioDurationSec = Number.isFinite(audioDur) && audioDur > 0 ? audioDur : durationSec;

  return {
    durationSec,
    videoDurationSec,
    audioDurationSec,
    hasVideo: Boolean(videoStream),
    hasAudio: Boolean(audioStream),
    width: videoStream?.width ?? 0,
    height: videoStream?.height ?? 0,
  };
}

export async function ensureChunkHasAudio(videoPath: string): Promise<void> {
  const info = await probeStreamInfo(videoPath);
  if (!info.hasVideo || info.durationSec <= 0) {
    throw new Error('Chunk MP4 verification failed: missing video stream or invalid duration.');
  }
  if (info.hasAudio) {
    return;
  }

  const tmpFixed = `${videoPath}.with_audio.mp4`;
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      videoPath,
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=stereo',
      '-map',
      '0:v',
      '-map',
      '1:a',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-ar',
      '44100',
      '-ac',
      '2',
      '-b:a',
      '128k',
      '-shortest',
      tmpFixed,
    ],
    FFMPEG_EXEC_OPTS,
  );
  fs.renameSync(tmpFixed, videoPath);
}

export async function verifyMp4WithFfprobe(videoPath: string): Promise<{ durationSec: number; width: number; height: number }> {
  const info = await probeStreamInfo(videoPath);
  if (!info.hasVideo || !info.hasAudio || !Number.isFinite(info.durationSec) || info.durationSec <= 0) {
    throw new Error('MP4 verification failed: missing video/audio stream or invalid duration.');
  }

  return {
    durationSec: info.durationSec,
    width: info.width,
    height: info.height,
  };
}

export function planChunksByDuration<T>(
  items: T[],
  getDurationSec: (item: T) => number,
  maxChunkSec = 52,
): T[][] {
  if (items.length === 0) return [];
  const limit = Math.max(15, maxChunkSec);
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentSec = 0;

  for (const item of items) {
    const dur = Math.max(1, getDurationSec(item));
    if (current.length > 0 && currentSec + dur > limit) {
      chunks.push(current);
      current = [item];
      currentSec = dur;
    } else {
      current.push(item);
      currentSec += dur;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

export function buildXfadeFilterComplex(
  durations: number[],
  dims: { width: number; height: number },
  transitionStyle: ChunkTransition = 'fade',
  transitionDuration = 0.6,
): { filterComplex: string; effectiveTransitionSec: number } {
  const n = durations.length;
  if (n < 2) {
    return { filterComplex: '', effectiveTransitionSec: 0 };
  }

  const minDur = Math.min(...durations);
  const clampedTransition = Math.max(
    0.25,
    Math.min(1.5, transitionDuration, minDur * 0.30),
  );
  const effectiveTransitionSec =
    transitionStyle === 'none' ? 0 : Number(clampedTransition.toFixed(2));

  const filterParts: string[] = [];

  for (let i = 0; i < n; i++) {
    filterParts.push(
      `[${i}:v]fps=30,scale=${dims.width}:${dims.height}:force_original_aspect_ratio=decrease,pad=${dims.width}:${dims.height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p,setsar=1,setpts=PTS-STARTPTS,settb=AVTB[v${i}]`,
    );
    filterParts.push(
      `[${i}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`,
    );
  }

  if (transitionStyle === 'none' || effectiveTransitionSec <= 0) {
    const concatInputs = durations.map((_, i) => `[v${i}][a${i}]`).join('');
    filterParts.push(`${concatInputs}concat=n=${n}:v=1:a=1[vout][aout]`);
    return { filterComplex: filterParts.join(';'), effectiveTransitionSec: 0 };
  }

  let cumDuration = durations[0];
  for (let i = 1; i < n; i++) {
    const offset = Math.max(0.1, Number((cumDuration - effectiveTransitionSec).toFixed(3)));
    const vInA = i === 1 ? 'v0' : `vx${i - 1}`;
    const vOut = i === n - 1 ? 'vout' : `vx${i}`;
    filterParts.push(
      `[${vInA}][v${i}]xfade=transition=${transitionStyle}:duration=${effectiveTransitionSec.toFixed(2)}:offset=${offset}[${vOut}]`,
    );

    const aInA = i === 1 ? 'a0' : `ax${i - 1}`;
    const aOut = i === n - 1 ? 'aout' : `ax${i}`;
    filterParts.push(
      `[${aInA}][a${i}]acrossfade=d=${effectiveTransitionSec.toFixed(2)}:c1=tri:c2=tri[${aOut}]`,
    );

    cumDuration = offset + durations[i];
  }

  return {
    filterComplex: filterParts.join(';'),
    effectiveTransitionSec,
  };
}

async function crossfadeAudioFiles(
  chunkPaths: string[],
  videoDurations: number[],
  transitionSec: number,
  outWavPath: string,
  scratchDir: string,
): Promise<void> {
  if (chunkPaths.length === 1) {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        chunkPaths[0],
        '-af',
        `aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS,apad,atrim=0:${videoDurations[0].toFixed(4)}`,
        '-vn',
        '-c:a',
        'pcm_s16le',
        outWavPath,
      ],
      FFMPEG_EXEC_OPTS,
    );
    return;
  }

  // Extract each chunk's audio trimmed/padded to exact videoDuration so A/V never drifts
  const wavChunks: string[] = [];
  for (let i = 0; i < chunkPaths.length; i++) {
    const wPath = path.join(scratchDir, `aud_${String(i).padStart(3, '0')}.wav`);
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        chunkPaths[i],
        '-af',
        `aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS,apad,atrim=0:${videoDurations[i].toFixed(4)},asetpts=PTS-STARTPTS`,
        '-vn',
        '-c:a',
        'pcm_s16le',
        wPath,
      ],
      FFMPEG_EXEC_OPTS,
    );
    wavChunks.push(wPath);
  }

  // Fold audio acrossfade in batches of max 8 inputs to keep memory tiny even for 30+ chunks
  let currentList = wavChunks;
  let round = 0;
  while (currentList.length > 1) {
    round++;
    const nextList: string[] = [];
    for (let i = 0; i < currentList.length; i += 8) {
      const batch = currentList.slice(i, i + 8);
      if (batch.length === 1) {
        nextList.push(batch[0]);
        continue;
      }
      const isFinal = currentList.length <= 8;
      const batchOut = isFinal
        ? outWavPath
        : path.join(scratchDir, `aud_r${round}_${i}.wav`);
      const args = ['-y', '-loglevel', 'error'];
      for (const b of batch) {
        args.push('-i', b);
      }
      const filters: string[] = [];
      for (let j = 0; j < batch.length; j++) {
        filters.push(`[${j}:a]asetpts=PTS-STARTPTS[a${j}]`);
      }
      for (let j = 1; j < batch.length; j++) {
        const inA = j === 1 ? 'a0' : `ax${j - 1}`;
        const outA = j === batch.length - 1 ? 'aout' : `ax${j}`;
        filters.push(`[${inA}][a${j}]acrossfade=d=${transitionSec.toFixed(2)}:c1=tri:c2=tri[${outA}]`);
      }
      args.push('-filter_complex', filters.join(';'), '-map', '[aout]', '-c:a', 'pcm_s16le', batchOut);
      await execFileAsync('ffmpeg', args, FFMPEG_EXEC_OPTS);
      nextList.push(batchOut);
    }
    currentList = nextList;
  }
}

export async function mergeVideoChunksWithTransition(params: {
  chunkPaths: string[];
  outputVideoPath: string;
  aspectRatio: AspectRatio;
  transitionStyle?: ChunkTransition;
  transitionDuration?: number;
  onProgress?: (percent: number, detail: string) => Promise<void>;
}): Promise<{ durationSec: number; width: number; height: number }> {
  if (params.chunkPaths.length === 0) {
    throw new Error('No video chunks provided to merge.');
  }

  fs.mkdirSync(path.dirname(params.outputVideoPath), { recursive: true });

  // Ensure every chunk has a valid audio track (handles silent outro chunks)
  for (const chunkPath of params.chunkPaths) {
    await ensureChunkHasAudio(chunkPath);
  }

  if (params.chunkPaths.length === 1) {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        params.chunkPaths[0],
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        params.outputVideoPath,
      ],
      FFMPEG_EXEC_OPTS,
    );
    return verifyMp4WithFfprobe(params.outputVideoPath);
  }

  const dims = ASPECT_RATIO_DIMENSIONS[params.aspectRatio];
  const transitionStyle: ChunkTransition = params.transitionStyle ?? 'fade';
  const transitionDuration = params.transitionDuration ?? 0.6;

  if (params.onProgress) {
    await params.onProgress(
      15,
      `Verifying ${params.chunkPaths.length} chunks before ${transitionStyle} transition merge...`,
    );
  }

  const videoDurations: number[] = [];
  for (const chunkPath of params.chunkPaths) {
    const info = await probeStreamInfo(chunkPath);
    if (!info.hasVideo || !info.hasAudio || info.videoDurationSec <= 0) {
      throw new Error(`Invalid chunk file: ${path.basename(chunkPath)}`);
    }
    videoDurations.push(info.videoDurationSec);
  }

  const minDur = Math.min(...videoDurations);
  const clampedTransition = Math.max(0.25, Math.min(1.5, transitionDuration, minDur * 0.30));
  const effectiveTransitionSec =
    transitionStyle === 'none' ? 0 : Number(clampedTransition.toFixed(2));

  const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-merge-'));

  try {
    // Direct cut ('none'): normalize each chunk one-by-one (~100MB RAM) then lossless concat
    if (transitionStyle === 'none' || effectiveTransitionSec <= 0) {
      const normalizedPaths: string[] = [];
      for (let i = 0; i < params.chunkPaths.length; i++) {
        const normPath = path.join(scratchDir, `norm_${String(i).padStart(3, '0')}.mp4`);
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-loglevel',
            'error',
            '-i',
            params.chunkPaths[i],
            '-vf',
            `fps=30,scale=${dims.width}:${dims.height}:force_original_aspect_ratio=decrease,pad=${dims.width}:${dims.height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p,setsar=1,setpts=PTS-STARTPTS`,
            '-af',
            `aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS,apad,atrim=0:${videoDurations[i].toFixed(4)}`,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-pix_fmt',
            'yuv420p',
            '-r',
            '30',
            '-video_track_timescale',
            '90000',
            '-c:a',
            'aac',
            '-ar',
            '44100',
            '-ac',
            '2',
            '-b:a',
            '192k',
            normPath,
          ],
          FFMPEG_EXEC_OPTS,
        );
        normalizedPaths.push(normPath);
        if (params.onProgress) {
          const pct = Math.round(20 + ((i + 1) / params.chunkPaths.length) * 65);
          await params.onProgress(
            pct,
            `Normalized chunk ${i + 1}/${params.chunkPaths.length} for direct merge...`,
          );
        }
      }

      const concatFile = path.join(scratchDir, 'concat_norm.txt');
      fs.writeFileSync(
        concatFile,
        normalizedPaths.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'),
        'utf8',
      );
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          concatFile,
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          params.outputVideoPath,
        ],
        FFMPEG_EXEC_OPTS,
      );
      return verifyMp4WithFfprobe(params.outputVideoPath);
    }

    // 2 chunks: only 2 decoders, safe and fastest in single pass
    if (params.chunkPaths.length === 2) {
      if (params.onProgress) {
        await params.onProgress(55, `Merging 2 chunks with ${transitionStyle} (${effectiveTransitionSec}s) transition...`);
      }
      const { filterComplex } = buildXfadeFilterComplex(
        videoDurations,
        dims,
        transitionStyle,
        effectiveTransitionSec,
      );
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-i',
          params.chunkPaths[0],
          '-i',
          params.chunkPaths[1],
          '-filter_complex',
          filterComplex,
          '-map',
          '[vout]',
          '-map',
          '[aout]',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-pix_fmt',
          'yuv420p',
          '-r',
          '30',
          '-video_track_timescale',
          '90000',
          '-c:a',
          'aac',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-b:a',
          '192k',
          '-movflags',
          '+faststart',
          params.outputVideoPath,
        ],
        FFMPEG_EXEC_OPTS,
      );
      return verifyMp4WithFfprobe(params.outputVideoPath);
    }

    // >= 3 chunks: Low-Memory Boundary-Overlap Video + Separate Audio Crossfade (max 2 decoders at once!)
    const T = effectiveTransitionSec;
    const scaleNorm = `fps=30,scale=${dims.width}:${dims.height}:force_original_aspect_ratio=decrease,pad=${dims.width}:${dims.height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p,setsar=1,setpts=PTS-STARTPTS`;
    const videoSegments: string[] = [];

    for (let i = 0; i < params.chunkPaths.length; i++) {
      const start = i === 0 ? 0 : T;
      const end = i === params.chunkPaths.length - 1 ? videoDurations[i] : videoDurations[i] - T;
      const dur = Math.max(0.1, end - start);
      const midPath = path.join(scratchDir, `v_mid_${String(i).padStart(3, '0')}.mp4`);

      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-ss',
          start.toFixed(4),
          '-t',
          dur.toFixed(4),
          '-i',
          params.chunkPaths[i],
          '-vf',
          scaleNorm,
          '-an',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-pix_fmt',
          'yuv420p',
          '-r',
          '30',
          '-video_track_timescale',
          '90000',
          '-g',
          '30',
          midPath,
        ],
        FFMPEG_EXEC_OPTS,
      );
      videoSegments.push(midPath);

      if (i < params.chunkPaths.length - 1) {
        const transPath = path.join(scratchDir, `v_trans_${String(i).padStart(3, '0')}.mp4`);
        const tailStart = Math.max(0, videoDurations[i] - T - 0.03);
        const tailPad = `tpad=stop_mode=clone:stop_duration=0.15,trim=duration=${T.toFixed(4)},setpts=PTS-STARTPTS,settb=AVTB`;
        const headPad = `tpad=stop_mode=clone:stop_duration=0.15,trim=duration=${T.toFixed(4)},setpts=PTS-STARTPTS,settb=AVTB`;

        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-loglevel',
            'error',
            '-ss',
            tailStart.toFixed(4),
            '-t',
            (T + 0.1).toFixed(4),
            '-i',
            params.chunkPaths[i],
            '-ss',
            '0',
            '-t',
            (T + 0.1).toFixed(4),
            '-i',
            params.chunkPaths[i + 1],
            '-filter_complex',
            `[0:v]${scaleNorm},${tailPad}[va];[1:v]${scaleNorm},${headPad}[vb];[va][vb]xfade=transition=${transitionStyle}:duration=${T.toFixed(2)}:offset=0,trim=duration=${T.toFixed(4)}[vout]`,
            '-map',
            '[vout]',
            '-an',
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-pix_fmt',
            'yuv420p',
            '-r',
            '30',
            '-video_track_timescale',
            '90000',
            '-g',
            '30',
            transPath,
          ],
          FFMPEG_EXEC_OPTS,
        );
        videoSegments.push(transPath);
      }

      if (params.onProgress) {
        const pct = Math.round(20 + ((i + 1) / params.chunkPaths.length) * 55);
        await params.onProgress(
          pct,
          `Merging chunk ${i + 1}/${params.chunkPaths.length} (${transitionStyle} ${T}s)...`,
        );
      }
    }

    if (params.onProgress) {
      await params.onProgress(80, 'Joining merged video segments & crossfading audio...');
    }

    const vConcatList = path.join(scratchDir, 'v_concat.txt');
    fs.writeFileSync(
      vConcatList,
      videoSegments.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'),
      'utf8',
    );
    const vMergedPath = path.join(scratchDir, 'v_merged.mp4');
    await execFileAsync(
      'ffmpeg',
      ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', vConcatList, '-c:v', 'copy', vMergedPath],
      FFMPEG_EXEC_OPTS,
    );

    const aMergedPath = path.join(scratchDir, 'a_merged.wav');
    await crossfadeAudioFiles(params.chunkPaths, videoDurations, T, aMergedPath, scratchDir);

    if (params.onProgress) {
      await params.onProgress(92, 'Finalizing MP4 container...');
    }

    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        vMergedPath,
        '-i',
        aMergedPath,
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-b:a',
        '192k',
        '-shortest',
        '-movflags',
        '+faststart',
        params.outputVideoPath,
      ],
      FFMPEG_EXEC_OPTS,
    );

    return verifyMp4WithFfprobe(params.outputVideoPath);
  } finally {
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
}

export async function mixBgmIntoVideo(params: {
  inputVideoPath: string;
  outputVideoPath: string;
  workDir: string;
  customBgmPath?: string | null;
  bgMusicVolume?: number;
}): Promise<{ durationSec: number; width: number; height: number }> {
  fs.mkdirSync(params.workDir, { recursive: true });
  const bgmSource =
    params.customBgmPath && fs.existsSync(params.customBgmPath)
      ? params.customBgmPath
      : path.join(params.workDir, 'ambient_bgm.wav');
  if (!params.customBgmPath || !fs.existsSync(params.customBgmPath)) {
    await generateAmbientBgm(bgmSource);
  }

  const vol = Math.max(0.02, Math.min(0.8, params.bgMusicVolume ?? 0.18));
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      params.inputVideoPath,
      '-stream_loop',
      '-1',
      '-i',
      bgmSource,
      '-filter_complex',
      `[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[voice];[1:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,volume=${vol.toFixed(2)}[bgm];[voice][bgm]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]`,
      '-map',
      '0:v',
      '-map',
      '[aout]',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-ar',
      '44100',
      '-ac',
      '2',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      params.outputVideoPath,
    ],
    FFMPEG_EXEC_OPTS,
  );

  return verifyMp4WithFfprobe(params.outputVideoPath);
}

export async function renderQuizVideo(input: RenderVideoInput): Promise<{ durationSec: number; width: number; height: number }> {
  const dims = ASPECT_RATIO_DIMENSIONS[input.aspectRatio];
  const segDir = path.join(input.workDir, 'segments');
  const chunksDir = path.join(input.workDir, 'chunks');
  const timerDir = path.join(input.workDir, 'timer_frames');
  fs.mkdirSync(segDir, { recursive: true });
  fs.mkdirSync(chunksDir, { recursive: true });
  fs.mkdirSync(path.dirname(input.outputVideoPath), { recursive: true });

  if (input.onProgress) {
    await input.onProgress('creating_countdown', 10, 'Generating visual countdown timer overlays...');
  }

  const timerFrames = await renderCountdownOverlayFrames(timerDir, dims, input.settings);
  const tickWav = path.join(segDir, 'tick_1s.wav');
  const revealSec = Math.max(1, Math.min(10, input.settings.revealDuration || 3));
  const chimeWav = path.join(segDir, 'reveal_chime.wav');
  await generateTickAudio(tickWav);
  await generateRevealChime(chimeWav, revealSec);

  const countdownSec = Math.max(3, Math.min(30, input.settings.countdownDuration || 10));
  const skipNarration = Boolean(input.settings.skipNarration);
  const questionChunks = planChunksByDuration(
    input.questions,
    (q) => (skipNarration || !q.audioPath ? 0 : (q.audioDurationSec || 5.5)) + countdownSec + revealSec,
    54,
  );

  // Manifest signature ensures cached chunks are only reused if exact inputs match
  const sig = crypto
    .createHash('sha1')
    .update(
      JSON.stringify({
        aspectRatio: input.aspectRatio,
        countdownSec,
        revealSec,
        skipNarration,
        timerStyle: input.settings.timerStyle,
        timerPosition: input.settings.timerPosition,
        timerSize: input.settings.timerSize,
        timerColor: input.settings.timerColor,
        timerBgColor: input.settings.timerBgColor,
        showEndingScreen: input.settings.showEndingScreen,
        channelName: input.settings.channelName,
        chunkPlan: questionChunks.map((c) => c.map((q) => q.data.question_number)),
        questions: input.questions.map((q) => ({
          num: q.data.question_number,
          text: q.data.question,
          ans: q.data.correct_answer,
          dur: skipNarration || !q.audioPath ? 0 : q.audioDurationSec,
        })),
      }),
    )
    .digest('hex')
    .slice(0, 12);

  const manifestPath = path.join(chunksDir, 'ffmpeg_manifest.json');
  let canReuseChunks = false;
  if (fs.existsSync(manifestPath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { sig?: string };
      canReuseChunks = saved.sig === sig;
    } catch {
      canReuseChunks = false;
    }
  }
  if (!canReuseChunks) {
    fs.writeFileSync(manifestPath, JSON.stringify({ sig }), 'utf8');
  }

  const totalQ = input.questions.length;
  let processedQ = 0;
  const chunkPaths: string[] = [];

  for (let cIdx = 0; cIdx < questionChunks.length; cIdx++) {
    const chunkQuestions = questionChunks[cIdx];
    const isLastChunk = cIdx === questionChunks.length - 1;
    const chunkFile = path.join(chunksDir, `ffmpeg_chunk_${String(cIdx + 1).padStart(2, '0')}.mp4`);

    if (canReuseChunks && fs.existsSync(chunkFile)) {
      try {
        await verifyMp4WithFfprobe(chunkFile);
        chunkPaths.push(chunkFile);
        processedQ += chunkQuestions.length;
        continue;
      } catch {
        // Re-render invalid chunk
      }
    }

    const chunkSegments: string[] = [];

    for (const q of chunkQuestions) {
      const qPad = String(q.data.question_number).padStart(2, '0');

      // Step 1 & 2: Display unmarked image + play Hindi TTS narration (unless narration is skipped)
      if (!skipNarration && q.audioPath && fs.existsSync(q.audioPath)) {
        const narrationDur = await probeExactAudioDuration(q.audioPath, q.audioDurationSec || 5.5);
        const narrationSeg = path.join(segDir, `seg_${qPad}_01_narration.mp4`);
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-loglevel',
            'error',
            '-loop',
            '1',
            '-t',
            narrationDur.toFixed(3),
            '-i',
            q.unmarkedPath,
            '-i',
            q.audioPath,
            '-c:v',
            'libx264',
            '-tune',
            'stillimage',
            '-pix_fmt',
            'yuv420p',
            '-r',
            '30',
            '-video_track_timescale',
            '90000',
            '-c:a',
            'aac',
            '-ar',
            '44100',
            '-ac',
            '2',
            '-b:a',
            '192k',
            '-t',
            narrationDur.toFixed(3),
            narrationSeg,
          ],
          FFMPEG_EXEC_OPTS,
        );
        chunkSegments.push(narrationSeg);
      }

      // Step 3: Countdown timer (10 -> 9 -> ... -> 1) composited over unmarked image
      for (let tIdx = 0; tIdx < timerFrames.length; tIdx++) {
        const tPad = String(tIdx).padStart(2, '0');
        const tickSeg = path.join(segDir, `seg_${qPad}_02_t${tPad}.mp4`);
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-loglevel',
            'error',
            '-loop',
            '1',
            '-t',
            '1',
            '-i',
            q.unmarkedPath,
            '-loop',
            '1',
            '-t',
            '1',
            '-i',
            timerFrames[tIdx],
            '-i',
            tickWav,
            '-filter_complex',
            '[0:v][1:v]overlay=0:0:shortest=1[v]',
            '-map',
            '[v]',
            '-map',
            '2:a',
            '-c:v',
            'libx264',
            '-pix_fmt',
            'yuv420p',
            '-r',
            '30',
            '-video_track_timescale',
            '90000',
            '-c:a',
            'aac',
            '-ar',
            '44100',
            '-ac',
            '2',
            '-b:a',
            '192k',
            '-t',
            '1',
            tickSeg,
          ],
          FFMPEG_EXEC_OPTS,
        );
        chunkSegments.push(tickSeg);
      }

      // Step 4: Reveal marked image with green highlighted correct option
      const revealSeg = path.join(segDir, `seg_${qPad}_03_reveal.mp4`);
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-loop',
          '1',
          '-t',
          String(revealSec),
          '-i',
          q.markedPath,
          '-i',
          chimeWav,
          '-c:v',
          'libx264',
          '-tune',
          'stillimage',
          '-pix_fmt',
          'yuv420p',
          '-r',
          '30',
          '-video_track_timescale',
          '90000',
          '-c:a',
          'aac',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-b:a',
          '192k',
          '-t',
          String(revealSec),
          revealSeg,
        ],
        FFMPEG_EXEC_OPTS,
      );
      chunkSegments.push(revealSeg);

      processedQ++;
      if (input.onProgress) {
        const pct = Math.round((processedQ / totalQ) * 100);
        await input.onProgress(
          'combining_video',
          pct,
          `Chunk ${cIdx + 1}/${questionChunks.length}: Encoded Q${q.data.question_number} (${processedQ}/${totalQ})`,
        );
      }
    }

    // Optional Ending Screen appended to final chunk
    if (isLastChunk && input.settings.showEndingScreen) {
      const endingImg = path.join(segDir, 'ending_screen.png');
      await renderEndingScreen(
        endingImg,
        dims,
        input.settings,
        input.questions.map((x) => x.data),
      );
      const endingSeg = path.join(segDir, 'seg_99_ending.mp4');
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-loop',
          '1',
          '-t',
          '4',
          '-i',
          endingImg,
          '-f',
          'lavfi',
          '-i',
          'anullsrc=r=44100:cl=stereo:d=4',
          '-c:v',
          'libx264',
          '-tune',
          'stillimage',
          '-pix_fmt',
          'yuv420p',
          '-r',
          '30',
          '-video_track_timescale',
          '90000',
          '-c:a',
          'aac',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-t',
          '4',
          endingSeg,
        ],
        FFMPEG_EXEC_OPTS,
      );
      chunkSegments.push(endingSeg);
    }

    const chunkConcatList = path.join(chunksDir, `chunk_${String(cIdx + 1).padStart(2, '0')}.txt`);
    fs.writeFileSync(
      chunkConcatList,
      chunkSegments.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'),
      'utf8',
    );
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        chunkConcatList,
        '-c',
        'copy',
        chunkFile,
      ],
      FFMPEG_EXEC_OPTS,
    );
    await verifyMp4WithFfprobe(chunkFile);
    chunkPaths.push(chunkFile);
  }

  const mergedNoBgmPath = path.join(segDir, 'merged_chunks.mp4');
  await mergeVideoChunksWithTransition({
    chunkPaths,
    outputVideoPath:
      input.settings.audioMode === 'voice_with_bgm' ? mergedNoBgmPath : input.outputVideoPath,
    aspectRatio: input.aspectRatio,
    transitionStyle: input.settings.transitionStyle ?? 'fade',
    transitionDuration: input.settings.transitionDuration ?? 0.6,
    onProgress: input.onProgress
      ? async (pct, detail) => {
          await input.onProgress!('final_export', pct, detail);
        }
      : undefined,
  });

  if (input.settings.audioMode === 'voice_with_bgm') {
    if (input.onProgress) {
      await input.onProgress('final_export', 85, 'Mixing background music track...');
    }
    return mixBgmIntoVideo({
      inputVideoPath: mergedNoBgmPath,
      outputVideoPath: input.outputVideoPath,
      workDir: segDir,
      customBgmPath: input.customBgmPath,
      bgMusicVolume: input.settings.bgMusicVolume,
    });
  }

  return verifyMp4WithFfprobe(input.outputVideoPath);
}
