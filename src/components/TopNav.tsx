import type { User } from '@firebase/auth';
import { KeyRound } from './Icons';

export type StudioTab = 'studio' | 'questions' | 'templates' | 'media' | 'projects';

interface TopNavProps {
  activeTab: StudioTab;
  onSelectTab: (tab: StudioTab) => void;
  user: User | null;
  authLoading: boolean;
  customKeyCount: number;
  onOpenApiKeys: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

const NAV_ITEMS: Array<{ id: StudioTab; label: string }> = [
  { id: 'studio', label: 'Studio' },
  { id: 'questions', label: 'Questions' },
  { id: 'templates', label: 'Templates' },
  { id: 'media', label: 'Video & Assets' },
  { id: 'projects', label: 'Projects' },
];

export function TopNav({
  activeTab,
  onSelectTab,
  user,
  authLoading,
  customKeyCount,
  onOpenApiKeys,
  onSignIn,
  onSignOut,
}: TopNavProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-400/15 bg-[#061024]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-6 py-3.5">
        <button
          type="button"
          onClick={() => onSelectTab('studio')}
          className="text-left text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#FFCC39]"
        >
          QuizVideo Studio
        </button>

        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#FFCC39] ${
                  isActive
                    ? 'text-[#FFCC39]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[15px] h-0.5 bg-[#FFCC39]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenApiKeys}
            title="Configure Website Default or Your Own API Keys"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/25 bg-[#0C1A36] px-3 py-2 text-xs font-semibold text-slate-200 hover:border-[#FFCC39]/50 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <KeyRound className="h-3.5 w-3.5 text-[#FFCC39]" />
            <span>API Keys</span>
            {customKeyCount > 0 && (
              <span className="rounded bg-[#FFCC39]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#FFCC39] tabular-nums">
                {customKeyCount} Own
              </span>
            )}
          </button>

          {authLoading ? (
            <span className="text-xs text-slate-400 whitespace-nowrap">Checking session...</span>
          ) : user ? (
            <button
              type="button"
              onClick={onSignOut}
              title={`Signed in as ${user.email ?? 'Google User'} — Click to sign out`}
              className="rounded-lg border border-slate-400/25 bg-[#0C1A36] px-4 py-2 text-xs font-semibold text-slate-200 hover:border-[#FFCC39]/50 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Sign Out ({user.displayName?.split(' ')[0] || user.email?.split('@')[0] || 'Account'})
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="rounded-lg bg-[#FFCC39] px-4 py-2 text-xs font-bold text-[#17264A] hover:bg-[#ffd65c] transition-colors whitespace-nowrap shrink-0"
            >
              Sign in with Google
            </button>
          )}
        </div>
      </div>

      {/* Mobile horizontal tab row */}
      <nav
        aria-label="Mobile navigation"
        className="flex md:hidden items-center gap-4 overflow-x-auto border-t border-slate-400/10 px-4 py-2"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`py-1 text-xs font-semibold whitespace-nowrap shrink-0 ${
                isActive ? 'text-[#FFCC39]' : 'text-slate-300'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
