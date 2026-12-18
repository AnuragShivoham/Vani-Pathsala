import { useState } from 'react';
import {
  Archive,
  Download,
  Film,
  Image as ImageIcon,
  KeyRound,
  Mic,
  Music,
  Save,
  Sliders,
  Upload,
} from './Icons';
import type {
  AspectRatio,
  ChunkTransition,
  ProjectDetail,
  TtsProvider,
  VideoEngine,
  VideoSettingsData,
} from '../shared/types';

interface MediaVideoStudioViewProps {
  project: ProjectDetail | null;
  authToken: string | null;
  json2videoConfigured: boolean;
  shotstackConfigured: boolean;
  deepgramConfigured: boolean;
  isBusy: boolean;
  onSaveSettings: (aspectRatio: AspectRatio, settings: VideoSettingsData) => Promise<void>;
  onRenderImages: () => void;
  onRenderAudio: () => void;
  onRenderVideo: () => void;
  onUploadQuestionAudio: (qNum: number, file: File) => Promise<void>;
  onUploadBgm: (file: File) => Promise<void>;
  onOpenApiKeys?: () => void;
}

export function MediaVideoStudioView({
  project,
  authToken,
  json2videoConfigured,
  shotstackConfigured,
  deepgramConfigured,
  isBusy,
  onSaveSettings,
  onRenderImages,
  onRenderAudio,
  onRenderVideo,
  onUploadQuestionAudio,
  onUploadBgm,
  onOpenApiKeys,
}: MediaVideoStudioViewProps) {
  const [settings, setSettings] = useState<VideoSettingsData | null>(project?.settings ?? null);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(project?.aspectRatio ?? '9:16');
  const [syncedId, setSyncedId] = useState<number | null>(project?.id ?? null);
  const [galleryFilter, setGalleryFilter] = useState<'both' | 'unmarked' | 'marked'>('both');
  const [savingSettings, setSavingSettings] = useState(false);

  if (project && project.id !== syncedId) {
    setSyncedId(project.id);
    setSettings(project.settings);
    setAspectRatio(project.aspectRatio);
  }

  if (!project || !settings) {
    return (
      <div className="rounded-xl border border-slate-400/15 bg-[#0C1A36] p-10 text-center space-y-3">
        <Film className="mx-auto h-10 w-10 text-[#FFCC39]" />
        <h2 className="text-xl font-bold text-white">No Active Quiz Project</h2>
        <p className="mx-auto max-w-md text-sm text-slate-300">
          Generate a new quiz video in Studio or reopen a saved project from Projects to inspect PNG slides, preview Hindi narrations, customize the countdown timer, and export MP4.
        </p>
      </div>
    );
  }

  const tokenQuery = authToken ? `?token=${encodeURIComponent(authToken)}` : '';
  const hasVideo = Boolean(project.videoPath);
  const hasImages = project.questions.some((q) => q.unmarked_image_path && q.marked_image_path);
  const hasAudio = project.questions.some((q) => q.audio_path);
  const effectiveEngine: VideoEngine =
    settings.videoEngine ??
    (json2videoConfigured ? 'json2video' : shotstackConfigured ? 'shotstack' : 'ffmpeg');
  const skipNarration = Boolean(settings.skipNarration);
  const canRenderVideo =
    (hasImages && skipNarration) ||
    (effectiveEngine === 'json2video' &&
      project.questions.length > 0 &&
      (json2videoConfigured || (shotstackConfigured && hasImages))) ||
    (effectiveEngine === 'shotstack' && hasImages && shotstackConfigured) ||
    (hasImages && hasAudio);

  const handleSave = async () => {
    setSavingSettings(true);
    try {
      await onSaveSettings(aspectRatio, settings);
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Top Export & Video Player Section */}
      <section className="rounded-xl border border-slate-400/15 bg-[#0C1A36] p-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          {/* Video Player or Render CTA */}
          <div className="w-full lg:w-[400px] shrink-0">
            {hasVideo && authToken ? (
              <div className="overflow-hidden rounded-xl border border-slate-400/20 bg-black">
                <video
                  controls
                  className="w-full max-h-[520px] object-contain"
                  src={`/api/projects/${project.id}/assets/video/quiz_video.mp4${tokenQuery}`}
                />
              </div>
            ) : (
              <div className="flex h-[320px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-400/25 bg-[#061024] p-6 text-center">
                <Film className="h-9 w-9 text-[#FFCC39] mb-3" />
                <div className="text-sm font-semibold text-white">MP4 Video Not Rendered Yet</div>
                <p className="mt-1 text-xs text-slate-400 max-w-xs">
                  Ensure images and Hindi narration are generated, then click Render Complete MP4.
                </p>
              </div>
            )}
          </div>

          {/* Actions & Download Hub */}
          <div className="flex-1 space-y-5">
            <div className="flex flex-col gap-1 border-b border-slate-400/10 pb-4">
              <h2 className="text-xl font-bold text-white">{project.title}</h2>
              <div className="text-xs text-slate-400 tabular-nums">
                {project.questionCount} Questions · {project.aspectRatio} · {project.language} · Status: {project.status}
              </div>
            </div>

            {/* Pipeline Render Triggers */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={isBusy}
                onClick={onRenderImages}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-400/25 bg-[#102247] px-4 py-2 text-xs font-semibold text-white hover:border-[#FFCC39]/50 disabled:opacity-50"
              >
                <ImageIcon className="h-4 w-4 text-[#FFCC39]" />
                Render {project.questions.length * 2} PNGs
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={onRenderAudio}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-400/25 bg-[#102247] px-4 py-2 text-xs font-semibold text-white hover:border-[#FFCC39]/50 disabled:opacity-50"
              >
                <Mic className="h-4 w-4 text-[#FFCC39]" />
                Generate Hindi TTS Audio
              </button>

              <button
                type="button"
                disabled={isBusy || !canRenderVideo}
                onClick={onRenderVideo}
                className="inline-flex items-center gap-2 rounded-lg bg-[#FFCC39] px-4 py-2 text-xs font-bold text-[#17264A] hover:bg-[#ffd65c] disabled:opacity-50"
              >
                <Film className="h-4 w-4" />
                Render Complete MP4 (
                {effectiveEngine === 'json2video'
                  ? shotstackConfigured
                    ? 'JSON2Video / Shotstack'
                    : 'JSON2Video'
                  : effectiveEngine === 'shotstack'
                    ? 'Shotstack'
                    : 'FFmpeg'}
                )
              </button>
            </div>

            {effectiveEngine === 'json2video' && !json2videoConfigured && !shotstackConfigured && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200">
                Add or update <span className="font-mono font-semibold">SHOTSTACK_API_KEY</span> or{' '}
                <span className="font-mono font-semibold">JSON2VIDEO_API_KEY</span> in AI Studio{' '}
                <span className="font-semibold text-white">Settings &gt; Secrets</span>, or switch Video Engine below to Built-in FFmpeg.
              </div>
            )}
            {effectiveEngine === 'shotstack' && !shotstackConfigured && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200">
                Add or update <span className="font-mono font-semibold">SHOTSTACK_API_KEY</span> in AI Studio{' '}
                <span className="font-semibold text-white">Settings &gt; Secrets</span> to render via Shotstack Cloud, or switch Video Engine below to Built-in FFmpeg.
              </div>
            )}
            {effectiveEngine === 'json2video' && json2videoConfigured && !shotstackConfigured && (
              <div className="rounded-lg border border-amber-500/25 bg-amber-950/20 px-3.5 py-2 text-xs text-amber-200">
                Optional fallback: add <span className="font-mono font-semibold">SHOTSTACK_API_KEY</span> in AI Studio{' '}
                <span className="font-semibold text-white">Settings &gt; Secrets</span> to automatically fall back to Shotstack if JSON2Video credits run out.
              </div>
            )}
            {!skipNarration && (settings.ttsProvider ?? 'deepgram') === 'deepgram' && !deepgramConfigured && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200">
                Add <span className="font-mono font-semibold">DEEPGRAM_API_KEY</span> in AI Studio{' '}
                <span className="font-semibold text-white">Settings &gt; Secrets</span> or via API Keys for Deepgram Hindi narration, or select Skip Narration below.
              </div>
            )}
            {onOpenApiKeys && (
              <div>
                <button
                  type="button"
                  onClick={onOpenApiKeys}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#061024] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-[#FFCC39]/50 hover:text-white transition-colors"
                >
                  <KeyRound className="h-3.5 w-3.5 text-[#FFCC39]" />
                  Configure Default / Own API Keys
                </button>
              </div>
            )}

            {/* Downloads Grid */}
            <div className="space-y-2.5 pt-2">
              <h3 className="text-xs font-semibold text-slate-300">Asset Downloads</h3>
              <div className="flex flex-wrap gap-2.5">
                {hasVideo && authToken && (
                  <a
                    href={`/api/projects/${project.id}/download/video${tokenQuery}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download MP4 Video
                  </a>
                )}

                {hasImages && authToken && (
                  <a
                    href={`/api/projects/${project.id}/download/images-zip${tokenQuery}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#061024] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-[#FFCC39]/40"
                  >
                    <Archive className="h-3.5 w-3.5 text-[#FFCC39]" />
                    All {project.questions.length * 2} PNGs (ZIP)
                  </a>
                )}

                {project.combinedAudioPath && authToken && (
                  <a
                    href={`/api/projects/${project.id}/download/combined-audio${tokenQuery}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#061024] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-[#FFCC39]/40"
                  >
                    <Music className="h-3.5 w-3.5 text-[#FFCC39]" />
                    Combined Narration (MP3)
                  </a>
                )}

                {hasAudio && authToken && (
                  <a
                    href={`/api/projects/${project.id}/download/audio-zip${tokenQuery}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#061024] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-[#FFCC39]/40"
                  >
                    <Archive className="h-3.5 w-3.5 text-slate-300" />
                    All Audio Files (ZIP)
                  </a>
                )}

                {authToken && (
                  <>
                    <a
                      href={`/api/projects/${project.id}/download/json${tokenQuery}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#061024] px-3 py-2 text-xs font-medium text-slate-200 hover:border-[#FFCC39]/40"
                    >
                      JSON
                    </a>
                    <a
                      href={`/api/projects/${project.id}/download/csv${tokenQuery}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#061024] px-3 py-2 text-xs font-medium text-slate-200 hover:border-[#FFCC39]/40"
                    >
                      CSV Answer Key
                    </a>
                    <a
                      href={`/api/projects/${project.id}/download/pdf${tokenQuery}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#061024] px-3 py-2 text-xs font-medium text-slate-200 hover:border-[#FFCC39]/40"
                    >
                      PDF Answer Key
                    </a>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Timer, Voice & Audio Mixer Settings */}
      <section className="rounded-xl border border-slate-400/15 bg-[#0C1A36] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-400/10 pb-3">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-[#FFCC39]" />
            <h3 className="text-base font-bold text-white">
              Countdown Timer, Voice & Audio Mixer Settings
            </h3>
          </div>
          <button
            type="button"
            disabled={savingSettings}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFCC39] px-3.5 py-2 text-xs font-bold text-[#17264A] hover:bg-[#ffd65c]"
          >
            <Save className="h-3.5 w-3.5" />
            {savingSettings ? 'Saving...' : 'Save Settings'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs text-slate-300 mb-1">Video Render Engine</label>
            <select
              value={effectiveEngine}
              onChange={(e) =>
                setSettings({ ...settings, videoEngine: e.target.value as VideoEngine })
              }
              className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white"
            >
              <option value="json2video">JSON2Video (Shotstack Fallback)</option>
              <option value="shotstack">Shotstack Cloud (60s Chunks)</option>
              <option value="ffmpeg">Built-in FFmpeg (60s Chunks)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Chunk Merge Transition</label>
            <select
              value={settings.transitionStyle ?? 'fade'}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  transitionStyle: e.target.value as ChunkTransition,
                })
              }
              className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white"
            >
              <option value="fade">Crossfade (Smooth)</option>
              <option value="slideleft">Slide Left</option>
              <option value="wipeleft">Wipe Left</option>
              <option value="dissolve">Dissolve</option>
              <option value="none">Direct Cut</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">
              Transition Duration ({(settings.transitionDuration ?? 0.6).toFixed(1)}s)
            </label>
            <input
              type="range"
              min={0.3}
              max={1.2}
              step={0.1}
              value={settings.transitionDuration ?? 0.6}
              onChange={(e) =>
                setSettings({ ...settings, transitionDuration: parseFloat(e.target.value) })
              }
              className="w-full accent-[#FFCC39] mt-2"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Aspect Ratio</label>
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
              className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white"
            >
              <option value="9:16">9:16 Vertical (1080×1920)</option>
              <option value="16:9">16:9 Landscape (1920×1080)</option>
              <option value="1:1">1:1 Square (1080×1080)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Countdown Duration (sec)</label>
            <input
              type="number"
              min={3}
              max={30}
              value={settings.countdownDuration}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  countdownDuration: Math.max(3, Math.min(30, Number(e.target.value) || 10)),
                })
              }
              className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Timer Style</label>
            <select
              value={settings.timerStyle}
              onChange={(e) =>
                setSettings({ ...settings, timerStyle: e.target.value as 'circular' | 'linear' })
              }
              className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white"
            >
              <option value="circular">Circular Progress Ring</option>
              <option value="linear">Linear Countdown Bar</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Timer Position</label>
            <select
              value={settings.timerPosition}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  timerPosition: e.target.value as 'top-right' | 'bottom-center' | 'above-options',
                })
              }
              className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white"
            >
              <option value="top-right">Top Right</option>
              <option value="bottom-center">Bottom Center</option>
              <option value="above-options">Above Options</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Timer Size</label>
            <select
              value={settings.timerSize}
              onChange={(e) =>
                setSettings({ ...settings, timerSize: e.target.value as 'sm' | 'md' | 'lg' })
              }
              className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white"
            >
              <option value="sm">Small (96px)</option>
              <option value="md">Medium (122px)</option>
              <option value="lg">Large (148px)</option>
            </select>
          </div>

          <div className="flex items-end gap-3">
            <div className="flex-1">
              <label className="block text-xs text-slate-300 mb-1">Timer Accent</label>
              <input
                type="color"
                value={settings.timerColor}
                onChange={(e) => setSettings({ ...settings, timerColor: e.target.value })}
                className="h-9 w-full rounded-lg border border-slate-400/20 bg-[#061024] p-1"
              />
            </div>
            <div className="flex-1">
              <label className="block text-xs text-slate-300 mb-1">Timer Background</label>
              <input
                type="color"
                value={settings.timerBgColor}
                onChange={(e) => setSettings({ ...settings, timerBgColor: e.target.value })}
                className="h-9 w-full rounded-lg border border-slate-400/20 bg-[#061024] p-1"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Narration Step</label>
            <select
              value={settings.skipNarration ? 'skip' : (settings.ttsProvider ?? 'deepgram')}
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'skip') {
                  setSettings({ ...settings, skipNarration: true });
                } else {
                  setSettings({
                    ...settings,
                    skipNarration: false,
                    ttsProvider: val as TtsProvider,
                  });
                }
              }}
              className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white"
            >
              <option value="deepgram">Deepgram Hindi/EN TTS</option>
              <option value="gemini">Gemini TTS</option>
              <option value="skip">Skip Narration Step</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Voice Gender</label>
            <select
              disabled={Boolean(settings.skipNarration)}
              value={settings.voiceGender}
              onChange={(e) =>
                setSettings({ ...settings, voiceGender: e.target.value as 'female' | 'male' })
              }
              className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white disabled:opacity-45"
            >
              <option value="female">Female (Anjali / Kore)</option>
              <option value="male">Male (Ajay / Charon)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">
              Voice Speed ({settings.voiceSpeed.toFixed(2)}x)
            </label>
            <input
              type="range"
              min={0.75}
              max={1.35}
              step={0.05}
              value={settings.voiceSpeed}
              onChange={(e) =>
                setSettings({ ...settings, voiceSpeed: parseFloat(e.target.value) })
              }
              className="w-full accent-[#FFCC39] mt-2"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Audio Track Mode</label>
            <select
              value={settings.audioMode}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  audioMode: e.target.value as 'voice_only' | 'voice_with_bgm',
                })
              }
              className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white"
            >
              <option value="voice_with_bgm">Voice + Background Music</option>
              <option value="voice_only">Voice Narration Only</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">
              BGM Volume ({Math.round(settings.bgMusicVolume * 100)}%)
            </label>
            <input
              type="range"
              min={0.04}
              max={0.6}
              step={0.02}
              value={settings.bgMusicVolume}
              onChange={(e) =>
                setSettings({ ...settings, bgMusicVolume: parseFloat(e.target.value) })
              }
              className="w-full accent-[#FFCC39] mt-2"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Upload Custom BGM (MP3/WAV)</label>
            <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-slate-200 hover:border-[#FFCC39]/40">
              <Upload className="h-3.5 w-3.5 text-[#FFCC39]" />
              <span>Choose Audio File</span>
              <input
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void onUploadBgm(file);
                }}
              />
            </label>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Channel / Brand Name (Outro)</label>
            <input
              type="text"
              value={settings.channelName}
              onChange={(e) => setSettings({ ...settings, channelName: e.target.value })}
              className="w-full rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-2 text-xs text-white"
            />
          </div>
        </div>
      </section>

      {/* PNG Image Gallery & Per-Question Audio Preview */}
      <section className="rounded-xl border border-slate-400/15 bg-[#0C1A36] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-400/10 pb-3">
          <div>
            <h3 className="text-base font-bold text-white">
              Slide Gallery & Per-Question Narration ({project.questions.length} Questions)
            </h3>
            <p className="text-xs text-slate-400">
              Verify unmarked and answer-marked PNGs side by side and preview Hindi voice clips before final MP4 render.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#061024]">
            {(['both', 'unmarked', 'marked'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setGalleryFilter(mode)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize transition-colors ${
                  galleryFilter === mode
                    ? 'bg-[#FFCC39] text-[#17264A]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {project.questions.map((q) => {
            const unmarkedUrl = q.unmarked_image_path && authToken
              ? `/api/projects/${project.id}/assets/images/${q.unmarked_image_path}${tokenQuery}`
              : null;
            const markedUrl = q.marked_image_path && authToken
              ? `/api/projects/${project.id}/assets/images/${q.marked_image_path}${tokenQuery}`
              : null;
            const audioUrl = q.audio_path && authToken
              ? `/api/projects/${project.id}/assets/audio/${q.audio_path}${tokenQuery}`
              : null;

            return (
              <div
                key={q.question_number}
                className="rounded-xl border border-slate-400/15 bg-[#061024] p-4 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold tabular-nums text-[#FFCC39]">
                    Q{String(q.question_number).padStart(2, '0')} · Answer {q.correct_answer}
                  </span>
                  <span className="text-xs text-slate-400 truncate max-w-[260px]">
                    {q.question}
                  </span>
                </div>

                {/* Unmarked + Marked PNGs */}
                <div className={`grid gap-3 ${galleryFilter === 'both' ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  {(galleryFilter === 'both' || galleryFilter === 'unmarked') && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>Unmarked</span>
                        {unmarkedUrl && (
                          <a href={unmarkedUrl} download className="text-[#FFCC39] hover:underline">
                            PNG
                          </a>
                        )}
                      </div>
                      {unmarkedUrl ? (
                        <img
                          src={unmarkedUrl}
                          alt={`Question ${q.question_number} unmarked slide`}
                          className="w-full rounded-lg border border-slate-400/15 bg-[#071b43] object-contain max-h-64"
                        />
                      ) : (
                        <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-slate-400/20 text-xs text-slate-500">
                          Not rendered
                        </div>
                      )}
                    </div>
                  )}

                  {(galleryFilter === 'both' || galleryFilter === 'marked') && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-emerald-400">
                        <span>Answer Marked</span>
                        {markedUrl && (
                          <a href={markedUrl} download className="text-emerald-400 hover:underline">
                            PNG
                          </a>
                        )}
                      </div>
                      {markedUrl ? (
                        <img
                          src={markedUrl}
                          alt={`Question ${q.question_number} marked slide`}
                          className="w-full rounded-lg border border-emerald-500/30 bg-[#071b43] object-contain max-h-64"
                        />
                      ) : (
                        <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-slate-400/20 text-xs text-slate-500">
                          Not rendered
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Audio Player + Custom Narration Upload */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-400/10">
                  {audioUrl ? (
                    <audio controls src={audioUrl} className="h-8 flex-1 min-w-[180px]" />
                  ) : (
                    <span className="text-xs text-slate-500">Narration pending</span>
                  )}

                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-400/20 px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-[#FFCC39]/40">
                    <Upload className="h-3 w-3 text-[#FFCC39]" />
                    <span>Custom Audio</span>
                    <input
                      type="file"
                      accept="audio/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void onUploadQuestionAudio(q.question_number, file);
                      }}
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
