import { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, ShieldCheck } from './Icons';
import type { ApiKeyMode, ApiKeyProvider, ApiKeyProviderStatus } from '../shared/types';

interface ApiKeysModalProps {
  isOpen: boolean;
  onClose: () => void;
  isSignedIn: boolean;
  providers: ApiKeyProviderStatus[];
  isLoading: boolean;
  isSaving: boolean;
  errorMessage: string | null;
  onSignIn: () => void;
  onSave: (
    updates: Partial<
      Record<ApiKeyProvider, { mode?: ApiKeyMode; apiKey?: string; clear?: boolean }>
    >,
  ) => Promise<boolean>;
}

interface DraftState {
  mode: ApiKeyMode;
  apiKey: string;
  clear: boolean;
}

const DEFAULT_PROVIDER_LIST: Array<{
  provider: ApiKeyProvider;
  label: string;
  description: string;
  envVar: string;
}> = [
  {
    provider: 'gemini',
    label: 'Gemini API Key',
    description: 'AI current-affairs search, MCQ generation, and Gemini TTS fallback.',
    envVar: 'GEMINI_API_KEY',
  },
  {
    provider: 'deepgram',
    label: 'Deepgram API Key',
    description: 'Fast Hindi (Flux) and English (Aura-2) voice narration.',
    envVar: 'DEEPGRAM_API_KEY',
  },
  {
    provider: 'json2video',
    label: 'JSON2Video API Key',
    description: 'Primary cloud video renderer with Azure voices.',
    envVar: 'JSON2VIDEO_API_KEY',
  },
  {
    provider: 'shotstack',
    label: 'Shotstack API Key',
    description: 'Cloud 60s chunk video renderer and automatic JSON2Video fallback.',
    envVar: 'SHOTSTACK_API_KEY',
  },
];

export function ApiKeysModal({
  isOpen,
  onClose,
  isSignedIn,
  providers,
  isLoading,
  isSaving,
  errorMessage,
  onSignIn,
  onSave,
}: ApiKeysModalProps) {
  const [drafts, setDrafts] = useState<Partial<Record<ApiKeyProvider, DraftState>>>({});
  const [localError, setLocalError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const initial: Partial<Record<ApiKeyProvider, DraftState>> = {};
    for (const p of providers) {
      initial[p.provider] = {
        mode: p.mode,
        apiKey: '',
        clear: false,
      };
    }
    setDrafts(initial);
    setLocalError(null);
    setSavedNotice(false);
  }, [isOpen, providers]);

  if (!isOpen) return null;

  const items: ApiKeyProviderStatus[] =
    providers.length > 0
      ? providers
      : DEFAULT_PROVIDER_LIST.map((item) => ({
          ...item,
          mode: 'default' as const,
          hasDefault: false,
          hasCustomKey: false,
          maskedHint: null,
          effectiveSource: 'none' as const,
        }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setSavedNotice(false);

    const updates: Partial<
      Record<ApiKeyProvider, { mode?: ApiKeyMode; apiKey?: string; clear?: boolean }>
    > = {};

    for (const item of items) {
      const draft = drafts[item.provider] ?? {
        mode: item.mode,
        apiKey: '',
        clear: false,
      };
      const typedKey = draft.apiKey.trim();
      const willHaveCustomKey = !draft.clear && (Boolean(typedKey) || item.hasCustomKey);

      if (draft.mode === 'custom' && !willHaveCustomKey) {
        setLocalError(
          `Enter your ${item.label} or switch it back to "Use Website Default".`,
        );
        return;
      }

      updates[item.provider] = {
        mode: draft.mode,
        ...(typedKey ? { apiKey: typedKey } : {}),
        ...(draft.clear ? { clear: true } : {}),
      };
    }

    const ok = await onSave(updates);
    if (ok) {
      setSavedNotice(true);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 py-6 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="api-keys-modal-title"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-400/20 bg-[#0C1A36] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-400/15 pb-4">
          <div className="space-y-1">
            <h2
              id="api-keys-modal-title"
              className="flex items-center gap-2 text-lg font-bold text-white"
            >
              <KeyRound className="h-5 w-5 text-[#FFCC39]" />
              API Key Preferences (Default vs Own Keys)
            </h2>
            <p className="text-xs text-slate-300">
              Use the website&apos;s default server keys or supply your own keys for higher personal quotas and billing isolation.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-400/20 bg-[#061024] px-3 py-1.5 text-xs font-semibold text-slate-300 hover:border-slate-300/40 hover:text-white"
          >
            Close
          </button>
        </div>

        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-950/25 px-3.5 py-2.5 text-xs text-emerald-200">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
          <span>
            Custom API keys are encrypted server-side (AES-256-GCM) per account, masked on entry, and never saved in browser storage or returned in responses.
          </span>
        </div>

        {!isSignedIn ? (
          <div className="mt-6 rounded-xl border border-slate-400/15 bg-[#061024] p-6 text-center space-y-4">
            <p className="text-sm text-slate-200">
              Sign in with Google to switch between website default API keys and your own personal keys.
            </p>
            <button
              type="button"
              onClick={onSignIn}
              className="rounded-lg bg-[#FFCC39] px-5 py-2.5 text-xs font-bold text-[#17264A] hover:bg-[#ffd65c]"
            >
              Sign in with Google
            </button>
          </div>
        ) : isLoading ? (
          <div className="py-10 text-center text-sm text-slate-300">
            Loading your API key preferences...
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
            {items.map((item) => {
              const draft = drafts[item.provider] ?? {
                mode: item.mode,
                apiKey: '',
                clear: false,
              };
              const hasSavedCustom = item.hasCustomKey && !draft.clear;
              const badgeText =
                draft.mode === 'custom' && (hasSavedCustom || draft.apiKey.trim())
                  ? 'Using Your Key'
                  : item.hasDefault
                    ? 'Using Website Default'
                    : 'Not Configured';
              const badgeClass =
                badgeText === 'Using Your Key'
                  ? 'border-[#FFCC39]/40 bg-[#FFCC39]/15 text-[#FFCC39]'
                  : badgeText === 'Using Website Default'
                    ? 'border-emerald-500/35 bg-emerald-950/40 text-emerald-300'
                    : 'border-amber-500/35 bg-amber-950/40 text-amber-300';

              return (
                <div
                  key={item.provider}
                  className="rounded-xl border border-slate-400/15 bg-[#061024] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-white">{item.label}</div>
                      <p className="text-xs text-slate-400">{item.description}</p>
                    </div>
                    <span
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold ${badgeClass}`}
                    >
                      {badgeText}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setDrafts((prev) => ({
                          ...prev,
                          [item.provider]: { ...draft, mode: 'default' },
                        }))
                      }
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        draft.mode === 'default'
                          ? 'border-[#FFCC39] bg-[#FFCC39] text-[#17264A]'
                          : 'border-slate-400/20 bg-[#0C1A36] text-slate-300 hover:text-white'
                      }`}
                    >
                      Use Website Default{' '}
                      {item.hasDefault ? '(Available)' : '(Unset)'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDrafts((prev) => ({
                          ...prev,
                          [item.provider]: { ...draft, mode: 'custom', clear: false },
                        }))
                      }
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        draft.mode === 'custom'
                          ? 'border-[#FFCC39] bg-[#FFCC39] text-[#17264A]'
                          : 'border-slate-400/20 bg-[#0C1A36] text-slate-300 hover:text-white'
                      }`}
                    >
                      Use My Own Key
                    </button>
                  </div>

                  {draft.mode === 'custom' && (
                    <div className="space-y-2 pt-1">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <input
                          type="password"
                          autoComplete="off"
                          spellCheck={false}
                          value={draft.apiKey}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [item.provider]: {
                                ...draft,
                                mode: 'custom',
                                apiKey: e.target.value,
                                clear: false,
                              },
                            }))
                          }
                          placeholder={
                            hasSavedCustom && item.maskedHint
                              ? `Saved (${item.maskedHint}) — paste new key to replace`
                              : `Paste your ${item.label}`
                          }
                          className="flex-1 rounded-lg border border-slate-400/25 bg-[#0C1A36] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-[#FFCC39] focus:outline-none"
                        />
                        {hasSavedCustom && (
                          <button
                            type="button"
                            onClick={() =>
                              setDrafts((prev) => ({
                                ...prev,
                                [item.provider]: {
                                  mode: 'default',
                                  apiKey: '',
                                  clear: true,
                                },
                              }))
                            }
                            className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-950/50"
                          >
                            Clear Saved Key
                          </button>
                        )}
                      </div>
                      {item.hasDefault && (
                        <p className="text-[11px] text-slate-400">
                          You can switch back to Website Default anytime without losing your saved key.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {(localError || errorMessage) && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-200">
                {localError || errorMessage}
              </div>
            )}

            {savedNotice && !localError && !errorMessage && (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-950/35 px-3.5 py-2.5 text-xs text-emerald-200">
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                API key preferences saved. New generation &amp; render jobs will use your updated settings.
              </div>
            )}

            <div className="flex items-center justify-end gap-3 border-t border-slate-400/15 pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-400/20 bg-[#061024] px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="rounded-lg bg-[#FFCC39] px-5 py-2 text-xs font-bold text-[#17264A] hover:bg-[#ffd65c] disabled:opacity-50"
              >
                {isSaving ? 'Saving...' : 'Save API Key Settings'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
