import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from '@firebase/auth';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase';
import { TopNav, type StudioTab } from './components/TopNav';
import { PromptStudioView, type StudioFormConfig } from './components/PromptStudioView';
import { QuestionsEditorView } from './components/QuestionsEditorView';
import { TemplateEditorView } from './components/TemplateEditorView';
import { MediaVideoStudioView } from './components/MediaVideoStudioView';
import { ProjectsLibraryView } from './components/ProjectsLibraryView';
import { ApiKeysModal } from './components/ApiKeysModal';
import { SAMPLE_PREVIEW_QUESTIONS } from './shared/sampleQuiz';
import type {
  ApiKeyMode,
  ApiKeyProvider,
  ApiKeyProviderStatus,
  AspectRatio,
  JobState,
  ProjectDetail,
  ProjectSummary,
  QuizQuestionData,
  TemplateData,
  VideoSettingsData,
} from './shared/types';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<StudioTab>('studio');

  const [config, setConfig] = useState<StudioFormConfig>({
    prompt: "Make today's top 20 current affairs questions video in Hindi.",
    quizDate: new Date().toISOString().slice(0, 10),
    language: 'Hindi',
    questionCount: 20,
    category: 'Current Affairs',
    aspectRatio: '9:16',
    templateId: null,
    videoEngine: 'json2video',
    ttsProvider: 'deepgram',
    skipNarration: false,
    transitionStyle: 'fade',
  });

  const [json2videoConfigured, setJson2videoConfigured] = useState(false);
  const [shotstackConfigured, setShotstackConfigured] = useState(false);
  const [deepgramConfigured, setDeepgramConfigured] = useState(false);
  const [apiKeysModalOpen, setApiKeysModalOpen] = useState(false);
  const [apiKeyStatuses, setApiKeyStatuses] = useState<ApiKeyProviderStatus[]>([]);
  const [apiKeysLoading, setApiKeysLoading] = useState(false);
  const [apiKeysSaving, setApiKeysSaving] = useState(false);
  const [apiKeysError, setApiKeysError] = useState<string | null>(null);
  const [templates, setTemplates] = useState<TemplateData[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectDetail | null>(null);
  const [activeJob, setActiveJob] = useState<JobState | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  const refreshEngineStatus = useCallback(async (token?: string | null) => {
    try {
      const res = await fetch('/api/video-engine/status', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        json2videoConfigured?: boolean;
        shotstackConfigured?: boolean;
        deepgramConfigured?: boolean;
      };
      if (typeof data.json2videoConfigured === 'boolean') {
        setJson2videoConfigured(data.json2videoConfigured);
      }
      if (typeof data.shotstackConfigured === 'boolean') {
        setShotstackConfigured(data.shotstackConfigured);
      }
      if (typeof data.deepgramConfigured === 'boolean') {
        setDeepgramConfigured(data.deepgramConfigured);
      }
    } catch {
      // Ignore transient engine status poll error
    }
  }, []);

  const loadApiKeys = useCallback(async () => {
    setApiKeysLoading(true);
    setApiKeysError(null);
    try {
      const res = await authFetch('/api/account/api-keys');
      const data = (await res.json()) as {
        providers?: ApiKeyProviderStatus[];
        error?: string;
      };
      if (!res.ok || !data.providers) {
        throw new Error(data.error || 'Failed to load API key settings.');
      }
      setApiKeyStatuses(data.providers);
    } catch (err) {
      setApiKeysError(err instanceof Error ? err.message : 'Failed to load API keys.');
    } finally {
      setApiKeysLoading(false);
    }
  }, []);

  const handleOpenApiKeys = useCallback(() => {
    setApiKeysError(null);
    setApiKeysModalOpen(true);
    if (user) {
      void loadApiKeys();
    }
  }, [user, loadApiKeys]);

  const handleSaveApiKeys = useCallback(
    async (
      updates: Partial<
        Record<ApiKeyProvider, { mode?: ApiKeyMode; apiKey?: string; clear?: boolean }>
      >,
    ) => {
      setApiKeysSaving(true);
      setApiKeysError(null);
      try {
        const res = await authFetch('/api/account/api-keys', {
          method: 'PUT',
          body: JSON.stringify({ updates }),
        });
        const data = (await res.json()) as {
          providers?: ApiKeyProviderStatus[];
          error?: string;
        };
        if (!res.ok || !data.providers) {
          throw new Error(data.error || 'Failed to save API key settings.');
        }
        setApiKeyStatuses(data.providers);
        const freshToken = (await auth.currentUser?.getIdToken()) ?? authToken;
        await refreshEngineStatus(freshToken);
        return true;
      } catch (err) {
        setApiKeysError(err instanceof Error ? err.message : 'Failed to save API keys.');
        return false;
      } finally {
        setApiKeysSaving(false);
      }
    },
    [authToken, refreshEngineStatus],
  );

  useEffect(() => {
    void refreshEngineStatus(null);
  }, [refreshEngineStatus]);

  const loadUserWorkspace = useCallback(async () => {
    try {
      const [tplRes, projRes] = await Promise.all([
        authFetch('/api/templates'),
        authFetch('/api/projects'),
      ]);
      if (tplRes.ok) {
        const tplJson = (await tplRes.json()) as { templates: TemplateData[] };
        setTemplates(tplJson.templates);
        const def = tplJson.templates.find((t) => t.isDefault) ?? tplJson.templates[0];
        if (def?.id) {
          setConfig((prev) => ({ ...prev, templateId: prev.templateId ?? def.id ?? null }));
        }
      }
      if (projRes.ok) {
        const projJson = (await projRes.json()) as { projects: ProjectSummary[] };
        setProjects(projJson.projects);
      }
    } catch (err) {
      console.error('Failed to load workspace:', err);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        const token = await nextUser.getIdToken();
        setAuthToken(token);
        await Promise.all([loadUserWorkspace(), loadApiKeys(), refreshEngineStatus(token)]);
      } else {
        setAuthToken(null);
        setApiKeyStatuses([]);
        setTemplates([]);
        setProjects([]);
        setActiveProject(null);
        setActiveJob(null);
        void refreshEngineStatus(null);
      }
      setAuthLoading(false);
    });
    return () => unsub();
  }, [loadUserWorkspace, loadApiKeys, refreshEngineStatus]);

  const openProject = useCallback(async (projectId: number) => {
    setErrorMessage(null);
    const res = await authFetch(`/api/projects/${projectId}`);
    if (!res.ok) {
      const err = (await res.json()) as { error?: string };
      setErrorMessage(err.error || 'Failed to open project.');
      return;
    }
    const data = (await res.json()) as { project: ProjectDetail };
    setActiveProject(data.project);
    setActiveJob(data.project.latestJob ?? null);
  }, []);

  const handleRetryJob = useCallback(async (jobId: number) => {
    setErrorMessage(null);
    const res = await authFetch(`/api/jobs/${jobId}/retry`, { method: 'POST' });
    const data = (await res.json()) as { jobId?: number; error?: string };
    if (!res.ok || !data.jobId) {
      setErrorMessage(data.error || 'Failed to retry job.');
      return;
    }
    const jobRes = await authFetch(`/api/jobs/${data.jobId}`);
    if (jobRes.ok) {
      const jobData = (await jobRes.json()) as { job: JobState };
      setActiveJob(jobData.job);
    }
  }, []);

  // Track browser online/offline connectivity and auto-resume when connection re-establishes
  useEffect(() => {
    const handleOffline = () => {
      setIsOnline(false);
    };

    const handleOnline = () => {
      setIsOnline(true);
      if (user) {
        void loadUserWorkspace();
      }
      if (activeJob && user) {
        void (async () => {
          try {
            const res = await authFetch(`/api/jobs/${activeJob.id}`);
            if (!res.ok) return;
            const data = (await res.json()) as { job: JobState };
            setActiveJob(data.job);
            if (data.job.status === 'completed') {
              await openProject(data.job.projectId);
              await loadUserWorkspace();
            } else if (
              data.job.status === 'failed' &&
              data.job.errorMessage &&
              /(internet|network|connection|fetch failed|timed out|econn|enotfound)/i.test(
                data.job.errorMessage,
              )
            ) {
              await handleRetryJob(data.job.id);
            }
          } catch {
            // Polling will continue once server is reachable
          }
        })();
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [activeJob, user, openProject, loadUserWorkspace, handleRetryJob]);

  // Poll active job status every 2 seconds while running, queued, or paused (only when online)
  useEffect(() => {
    if (
      !activeJob ||
      !isOnline ||
      (activeJob.status !== 'running' &&
        activeJob.status !== 'queued' &&
        activeJob.status !== 'paused')
    ) {
      return;
    }
    const timer = setInterval(async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        return;
      }
      try {
        const res = await authFetch(`/api/jobs/${activeJob.id}`);
        if (!res.ok) return;
        const data = (await res.json()) as { job: JobState };
        setActiveJob(data.job);
        if (data.job.status === 'completed' || data.job.status === 'failed') {
          await openProject(data.job.projectId);
          await loadUserWorkspace();
        }
      } catch {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setIsOnline(false);
        }
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [activeJob, isOnline, openProject, loadUserWorkspace]);

  const handleSignIn = async () => {
    setErrorMessage(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  };

  const handleGenerateFullVideo = async () => {
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const res = await authFetch('/api/projects/generate-full', {
        method: 'POST',
        body: JSON.stringify({
          ...config,
          settings: {
            videoEngine: config.videoEngine,
            ttsProvider: config.ttsProvider,
            skipNarration: config.skipNarration,
            transitionStyle: config.transitionStyle,
          },
        }),
      });
      const data = (await res.json()) as {
        project?: ProjectSummary;
        job?: JobState;
        error?: string;
      };
      if (!res.ok || !data.project || !data.job) {
        throw new Error(data.error || 'Failed to start generation.');
      }
      setActiveJob(data.job);
      setActiveProject({ ...data.project, questions: [], latestJob: data.job });
      await loadUserWorkspace();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Generation failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGenerateQuestionsOnly = async () => {
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const res = await authFetch('/api/projects/generate-questions', {
        method: 'POST',
        body: JSON.stringify({
          ...config,
          settings: {
            videoEngine: config.videoEngine,
            ttsProvider: config.ttsProvider,
            skipNarration: config.skipNarration,
            transitionStyle: config.transitionStyle,
          },
        }),
      });
      const data = (await res.json()) as { project?: ProjectDetail; error?: string };
      if (!res.ok || !data.project) {
        throw new Error(data.error || 'Failed to research questions.');
      }
      setActiveProject(data.project);
      setActiveJob(null);
      await loadUserWorkspace();
      setActiveTab('questions');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Question research failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateManualProject = async (payload: {
    title?: string;
    questions?: QuizQuestionData[];
    mcqCode?: string;
    countdownDuration?: number;
    autoRender: boolean;
  }) => {
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const res = await authFetch('/api/projects/create-manual', {
        method: 'POST',
        body: JSON.stringify({
          title: payload.title,
          quizDate: config.quizDate,
          language: config.language,
          category: config.category,
          aspectRatio: config.aspectRatio,
          templateId: config.templateId,
          questions: payload.questions,
          mcqCode: payload.mcqCode,
          autoRender: payload.autoRender,
          settings: {
            videoEngine: config.videoEngine,
            ttsProvider: config.ttsProvider,
            skipNarration: config.skipNarration,
            transitionStyle: config.transitionStyle,
            ...(payload.countdownDuration ? { countdownDuration: payload.countdownDuration } : {}),
          },
        }),
      });
      const data = (await res.json()) as {
        project?: ProjectDetail;
        job?: JobState;
        error?: string;
      };
      if (!res.ok || !data.project) {
        throw new Error(data.error || 'Failed to create manual quiz project.');
      }
      if (payload.autoRender && data.job) {
        setActiveJob(data.job);
        setActiveProject({ ...data.project, latestJob: data.job });
        setActiveTab('studio');
      } else {
        setActiveProject(data.project);
        setActiveJob(null);
        setActiveTab('questions');
      }
      await loadUserWorkspace();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Manual project creation failed.');
    } finally {
      setIsSubmitting(false);
    }
  };



  const handleSaveQuestions = async (questions: QuizQuestionData[]) => {
    if (!activeProject) return;
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await authFetch(`/api/projects/${activeProject.id}/questions`, {
        method: 'PUT',
        body: JSON.stringify({ questions }),
      });
      const data = (await res.json()) as { questions?: QuizQuestionData[]; error?: string };
      if (!res.ok || !data.questions) {
        throw new Error(data.error || 'Failed to save questions.');
      }
      setActiveProject((prev) => (prev ? { ...prev, questions: data.questions! } : null));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const triggerStageRender = async (endpoint: 'render-images' | 'render-audio' | 'render-video') => {
    if (!activeProject) return;
    setErrorMessage(null);
    const res = await authFetch(`/api/projects/${activeProject.id}/${endpoint}`, {
      method: 'POST',
    });
    const data = (await res.json()) as { jobId?: number; error?: string };
    if (!res.ok || !data.jobId) {
      setErrorMessage(data.error || 'Failed to trigger render job.');
      return;
    }
    const jobRes = await authFetch(`/api/jobs/${data.jobId}`);
    if (jobRes.ok) {
      const jobData = (await jobRes.json()) as { job: JobState };
      setActiveJob(jobData.job);
      setActiveTab('studio');
    }
  };

  const handleSaveTemplate = async (payload: {
    id?: number;
    name: string;
    htmlCode: string;
    cssCode: string;
    isDefault?: boolean;
  }) => {
    const res = await authFetch(
      payload.id ? `/api/templates/${payload.id}` : '/api/templates',
      {
        method: payload.id ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      },
    );
    const data = (await res.json()) as { template?: TemplateData; error?: string };
    if (!res.ok || !data.template) {
      throw new Error(data.error || 'Failed to save template.');
    }
    await loadUserWorkspace();
    if (data.template.id) {
      setConfig((prev) => ({ ...prev, templateId: data.template!.id! }));
    }
  };

  const handleDeleteTemplate = async (id: number) => {
    await authFetch(`/api/templates/${id}`, { method: 'DELETE' });
    await loadUserWorkspace();
  };

  const handleSaveProjectSettings = async (
    aspectRatio: AspectRatio,
    settings: VideoSettingsData,
  ) => {
    if (!activeProject) return;
    const res = await authFetch(`/api/projects/${activeProject.id}`, {
      method: 'PUT',
      body: JSON.stringify({ aspectRatio, settings }),
    });
    if (res.ok) {
      await openProject(activeProject.id);
    }
  };

  const handleUploadQuestionAudio = async (qNum: number, file: File) => {
    if (!activeProject) return;
    const form = new FormData();
    form.append('audio', file);
    const token = await auth.currentUser?.getIdToken();
    const res = await fetch(`/api/projects/${activeProject.id}/questions/${qNum}/upload-audio`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    if (res.ok) {
      await openProject(activeProject.id);
    }
  };

  const handleUploadBgm = async (file: File) => {
    if (!activeProject) return;
    const form = new FormData();
    form.append('bgm', file);
    const token = await auth.currentUser?.getIdToken();
    await fetch(`/api/projects/${activeProject.id}/upload-bgm`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
  };

  const handleDeleteProject = async (id: number) => {
    await authFetch(`/api/projects/${id}`, { method: 'DELETE' });
    if (activeProject?.id === id) {
      setActiveProject(null);
      setActiveJob(null);
    }
    await loadUserWorkspace();
  };

  const customKeyCount = apiKeyStatuses.filter(
    (item) => item.effectiveSource === 'custom',
  ).length;

  return (
    <div className="min-h-screen bg-[#061024] text-slate-100 flex flex-col">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        user={user}
        authLoading={authLoading}
        customKeyCount={customKeyCount}
        onOpenApiKeys={handleOpenApiKeys}
        onSignIn={handleSignIn}
        onSignOut={() => void logOut()}
      />

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:py-8">
        {activeTab === 'studio' && (
          <PromptStudioView
            config={config}
            onChangeConfig={setConfig}
            templates={templates}
            activeProject={activeProject}
            activeJob={activeJob}
            json2videoConfigured={json2videoConfigured}
            shotstackConfigured={shotstackConfigured}
            deepgramConfigured={deepgramConfigured}
            isSubmitting={isSubmitting}
            errorMessage={errorMessage}
            isOnline={isOnline}
            isSignedIn={Boolean(user)}
            onSignIn={handleSignIn}
            onGenerateFullVideo={handleGenerateFullVideo}
            onGenerateQuestionsOnly={handleGenerateQuestionsOnly}
            onCreateManualProject={handleCreateManualProject}
            onRetryJob={handleRetryJob}
            onNavigateTab={setActiveTab}
            onOpenApiKeys={handleOpenApiKeys}
          />
        )}

        {activeTab === 'questions' && (
          <QuestionsEditorView
            project={activeProject}
            authToken={authToken}
            isSignedIn={Boolean(user)}
            isSaving={isSubmitting}
            onSaveQuestions={handleSaveQuestions}
            onCreateManualProject={handleCreateManualProject}
            onTriggerRenderImages={() => void triggerStageRender('render-images')}
            onTriggerRenderVideo={() => void triggerStageRender('render-video')}
          />
        )}

        {activeTab === 'templates' && (
          <TemplateEditorView
            templates={templates}
            selectedTemplateId={config.templateId}
            previewQuestion={activeProject?.questions[0] ?? SAMPLE_PREVIEW_QUESTIONS[0]}
            totalQuestions={activeProject?.questionCount ?? config.questionCount}
            pageTitle={activeProject?.settings.pageTitle ?? 'Current Affairs Quiz'}
            quizDate={activeProject?.quizDate ?? config.quizDate}
            quizCategory={activeProject?.category ?? config.category}
            aspectRatio={activeProject?.aspectRatio ?? config.aspectRatio}
            isSignedIn={Boolean(user)}
            onSelectTemplate={(id) => setConfig((prev) => ({ ...prev, templateId: id }))}
            onSaveTemplate={handleSaveTemplate}
            onDeleteTemplate={handleDeleteTemplate}
          />
        )}

        {activeTab === 'media' && (
          <MediaVideoStudioView
            project={activeProject}
            authToken={authToken}
            json2videoConfigured={json2videoConfigured}
            shotstackConfigured={shotstackConfigured}
            deepgramConfigured={deepgramConfigured}
            isBusy={activeJob?.status === 'running'}
            onSaveSettings={handleSaveProjectSettings}
            onRenderImages={() => void triggerStageRender('render-images')}
            onRenderAudio={() => void triggerStageRender('render-audio')}
            onRenderVideo={() => void triggerStageRender('render-video')}
            onUploadQuestionAudio={handleUploadQuestionAudio}
            onUploadBgm={handleUploadBgm}
            onOpenApiKeys={handleOpenApiKeys}
          />
        )}

        {activeTab === 'projects' && (
          <ProjectsLibraryView
            projects={projects}
            activeProjectId={activeProject?.id ?? null}
            isSignedIn={Boolean(user)}
            onSignIn={handleSignIn}
            onOpenProject={async (id) => {
              await openProject(id);
              setActiveTab('media');
            }}
            onDeleteProject={(id) => void handleDeleteProject(id)}
            onNewProject={() => setActiveTab('studio')}
          />
        )}
      </main>

      <ApiKeysModal
        isOpen={apiKeysModalOpen}
        onClose={() => setApiKeysModalOpen(false)}
        isSignedIn={Boolean(user)}
        providers={apiKeyStatuses}
        isLoading={apiKeysLoading}
        isSaving={apiKeysSaving}
        errorMessage={apiKeysError}
        onSignIn={handleSignIn}
        onSave={handleSaveApiKeys}
      />
    </div>
  );
}
