import { FolderOpen, Plus, Trash2 } from './Icons';
import type { ProjectSummary } from '../shared/types';

interface ProjectsLibraryViewProps {
  projects: ProjectSummary[];
  activeProjectId: number | null;
  isSignedIn: boolean;
  onSignIn: () => void;
  onOpenProject: (id: number) => void;
  onDeleteProject: (id: number) => void;
  onNewProject: () => void;
}

export function ProjectsLibraryView({
  projects,
  activeProjectId,
  isSignedIn,
  onSignIn,
  onOpenProject,
  onDeleteProject,
  onNewProject,
}: ProjectsLibraryViewProps) {
  if (!isSignedIn) {
    return (
      <div className="rounded-xl border border-slate-400/15 bg-[#0C1A36] p-10 text-center space-y-4">
        <FolderOpen className="mx-auto h-10 w-10 text-[#FFCC39]" />
        <h2 className="text-xl font-bold text-white">Saved Quiz Projects</h2>
        <p className="mx-auto max-w-md text-sm text-slate-300">
          Sign in with Google to save your generated quiz questions, rendered PNG slides, Hindi voice narrations, and MP4 videos to your studio library.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="rounded-lg bg-[#FFCC39] px-5 py-2.5 text-sm font-bold text-[#17264A] hover:bg-[#ffd65c]"
        >
          Sign in with Google
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-400/15 bg-[#0C1A36] p-6 space-y-5">
      <div className="flex items-center justify-between gap-4 border-b border-slate-400/10 pb-4">
        <div>
          <h2 className="text-xl font-bold text-white">Saved Quiz Projects</h2>
          <p className="text-xs text-slate-400">
            Reopen any previous quiz project to edit questions, re-render with a new template, or download MP4 and PNGs.
          </p>
        </div>
        <button
          type="button"
          onClick={onNewProject}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFCC39] px-4 py-2 text-xs font-bold text-[#17264A] hover:bg-[#ffd65c]"
        >
          <Plus className="h-4 w-4" />
          New Quiz Video
        </button>
      </div>

      {projects.length === 0 ? (
        <div className="py-12 text-center space-y-2">
          <p className="text-sm text-slate-300">No saved projects yet.</p>
          <p className="text-xs text-slate-500">
            Create your first quiz video from the Studio prompt bar.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-400/15 text-xs font-semibold text-slate-400">
                <th className="py-3 pr-4">Project</th>
                <th className="py-3 px-3">Category</th>
                <th className="py-3 px-3">Language</th>
                <th className="py-3 px-3 text-right">Questions</th>
                <th className="py-3 px-3">Aspect</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 pl-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-400/10">
              {projects.map((p) => {
                const isActive = p.id === activeProjectId;
                return (
                  <tr key={p.id} className={isActive ? 'bg-[#102247]/70' : 'hover:bg-[#061024]/50'}>
                    <td className="py-3 pr-4">
                      <div className="font-semibold text-white">{p.title}</div>
                      <div className="text-xs text-slate-400 tabular-nums">{p.quizDate}</div>
                    </td>
                    <td className="py-3 px-3 text-slate-300">{p.category}</td>
                    <td className="py-3 px-3 text-slate-300">{p.language}</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200">
                      {p.questionCount}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-300">
                      {p.aspectRatio}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`text-xs font-semibold capitalize ${
                          p.status === 'completed'
                            ? 'text-emerald-400'
                            : p.status === 'failed'
                              ? 'text-red-400'
                              : p.status === 'running'
                                ? 'text-[#FFCC39]'
                                : 'text-slate-300'
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenProject(p.id)}
                          className="rounded-lg border border-slate-400/20 bg-[#102247] px-3 py-1.5 text-xs font-semibold text-white hover:border-[#FFCC39]/50"
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteProject(p.id)}
                          aria-label={`Delete project ${p.title}`}
                          className="p-1.5 rounded-lg border border-red-500/25 text-red-400 hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
