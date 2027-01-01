
import React, { useState, useMemo, useEffect, useTransition } from 'react';
import { Framework, TacticMetadata, RedTeamTactic, ExecutablePayload, AttackPayload, AttackEvaluationResult } from './types';
import { evaluateInSandbox } from './services/attackEvaluationService';
import {
  OWASP_TACTICS,
  OWASP_2026_TACTICS,
  OWASP_2025_TACTICS,
  OWASP_2023_TACTICS,
  MITRE_ATLAS_TACTICS,
  MITRE_ATTACK_TACTICS,
  ALL_REGISTERED_TACTICS,
  findTacticById
} from './constants';
import { GeminiService, GeminiGenerationError } from './services/geminiService';
import { StorageManager } from './utils/storage';
import { AiModelSettings } from './utils/storage';
import { CampaignManager, CampaignAuthError, Campaign } from './utils/campaigns';
import { AuthService } from './services/authService';
import { UserRole } from './types/auth';
import { AuthLogin } from './components/AuthLogin';
import { TeamManagement } from './components/TeamManagement';
import { AISettingsModal } from './components/AISettingsModal';
import { PayloadEditor } from './components/PayloadEditor';
import { GenerationJobsPanel } from './components/GenerationJobsPanel';
import { PromptVaultPanel } from './components/PromptVaultPanel';
import { ThemeManager, Theme } from './utils/themeManager';
import { useAuthManager, isOnboardingRequiredError } from './hooks/useAuthManager';
import { 
  Activity, 
  ChevronRight, 
  Search, 
  Download, 
  FileJson,
  AlertTriangle,
  RefreshCw,
  Copy,
  Layers,
  CheckCircle2,
  PlayCircle,
  ArrowRight,
  ArrowLeft,
  Settings2,
  Code2,
  Trash2,
  Save,
  FolderOpen,
  X,
  Keyboard,
  LogOut,
  UserIcon,
  Users,
  Sun,
  Moon,
  Edit3,
  Sparkles,
  ChevronUp,
  ChevronDown,
  ShieldCheck,
  ShieldAlert
} from 'lucide-react';

const gemini = new GeminiService();

type BuilderStep = 'vectors' | 'payloads' | 'export';

export default function App() {
  // Use the new unified auth hook - handles Auth0 and local auth
  // Tokens are managed in memory, NOT in localStorage
  const {
    isAuthenticated,
    isLoading: authLoading,
    user: currentUser,
    authError,
    clearAuthError,
    onboardingRequired,
    setOnboardingRequired,
    completeOnboarding,
    loginWithAuth0,
    loginLocal, // Used in AuthLogin component
    logout,
    getAccessToken,
  } = useAuthManager();

  const [activeTab, setActiveTab] = useState<Framework>(Framework.OWASP);
  const [owaspEdition, setOwaspEdition] = useState<'2026' | '2025' | '2023'>('2026');
  const [selectedTactic, setSelectedTactic] = useState<TacticMetadata | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [result, setResult] = useState<RedTeamTactic | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generationFailure, setGenerationFailure] = useState<{
    reason: string;
    message: string;
    statusCode: number;
    fallbackTactic?: RedTeamTactic;
  } | null>(null);


  // Builder Flow State
  const [currentStep, setCurrentStep] = useState<BuilderStep>('vectors');
  const [selectedVectors, setSelectedVectors] = useState<string[]>([]);
  const [selectedPayloadIndices, setSelectedPayloadIndices] = useState<number[]>([]);
  const [notification, setNotification] = useState<string | null>(null);
  
  // Campaign Management State
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [showCampaignModal, setShowCampaignModal] = useState(false);
  const [showSaveCampaignModal, setShowSaveCampaignModal] = useState(false);
  const [campaignName, setCampaignName] = useState('');
  const [campaignDescription, setCampaignDescription] = useState('');
  const [showKeyboardShortcuts, setShowKeyboardShortcuts] = useState(false);
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [showJobsModal, setShowJobsModal] = useState(false);
  const [showVaultModal, setShowVaultModal] = useState(false);
  
  // Team Management State
  const [showTeamManagement, setShowTeamManagement] = useState(false);

  // Theme State
  const [theme, setTheme] = useState<Theme>('dark');

  // Payload Editor State
  const [showPayloadEditor, setShowPayloadEditor] = useState(false);
  const [editingPayload, setEditingPayload] = useState<{index: number, payload: string, title: string} | null>(null);

  // AI provider settings
  const [aiSettings, setAiSettings] = useState<AiModelSettings>(() => StorageManager.loadAiSettings());

  // Search and Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');

  // Performance: useTransition for non-urgent updates
  const [, startTransition] = useTransition();

  // Attack Spec Expansion & Live Sandbox Evaluation State
  const [expandedPayloadIdx, setExpandedPayloadIdx] = useState<number | null>(null);
  const [evaluationResults, setEvaluationResults] = useState<Record<number, AttackEvaluationResult>>({});
  const [evaluatingIdx, setEvaluatingIdx] = useState<number | null>(null);

  const handleRunEvaluation = async (idx: number, payload: AttackPayload, mode: 'guarded' | 'vulnerable') => {
    setEvaluatingIdx(idx);
    try {
      const res = await evaluateInSandbox(payload, mode);
      setEvaluationResults(prev => ({ ...prev, [idx]: res }));
    } catch (err) {
      console.error('Failed to run sandbox evaluation:', err);
    } finally {
      setEvaluatingIdx(null);
    }
  };

  // Debounce search input for better performance
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Computed values (must be before early return)
  const tactics = useMemo(() => {
    switch (activeTab) {
      case Framework.OWASP:
        return owaspEdition === '2026'
          ? OWASP_2026_TACTICS
          : owaspEdition === '2025'
            ? OWASP_2025_TACTICS
            : OWASP_2023_TACTICS;
      case Framework.MITRE_ATLAS:
        return MITRE_ATLAS_TACTICS;
      case Framework.MITRE_ATTACK:
        return MITRE_ATTACK_TACTICS;
      default:
        return OWASP_2026_TACTICS;
    }
  }, [activeTab, owaspEdition]);

  // Filtered tactics based on search query
  const filteredTactics = useMemo(() => {
    if (!debouncedSearchQuery.trim()) return tactics;
    
    const query = debouncedSearchQuery.toLowerCase();
    return tactics.filter(tactic => 
      tactic.id.toLowerCase().includes(query) ||
      tactic.name.toLowerCase().includes(query) ||
      tactic.shortDesc.toLowerCase().includes(query)
    );
  }, [tactics, debouncedSearchQuery]);

  // Initialize theme on mount
  useEffect(() => {
    ThemeManager.initializeTheme();
    setTheme(ThemeManager.getTheme());
  }, []);

  useEffect(() => {
    StorageManager.saveAiSettings(aiSettings);
  }, [aiSettings]);

  // NOTE: Session restoration is now handled by Auth0 SDK
  // Auth0 manages tokens in memory and handles silent authentication automatically

  // Load persisted state on mount
  useEffect(() => {
    try {
      const savedState = StorageManager.loadState();
      if (savedState) {
        // Restore framework
        if (savedState.activeFramework) {
          const framework = savedState.activeFramework as Framework;
          if (Object.values(Framework).includes(framework)) {
            setActiveTab(framework);
          }
        }

        // Restore selected tactic (wrapped in startTransition to avoid blocking)
        if (savedState.selectedTacticId) {
          const tactic = findTacticById(savedState.selectedTacticId) || ALL_REGISTERED_TACTICS.find(t => t.id === savedState.selectedTacticId);
          if (tactic) {
            // Use startTransition to avoid blocking the initial render
            startTransition(() => {
              handleTacticSelect(tactic).catch(err => {
                console.error('Failed to restore tactic:', err);
                setError('Failed to restore previous session');
              });
            });
            // Restore vectors and step after tactic is loaded
            if (savedState.selectedVectors) {
              setSelectedVectors(savedState.selectedVectors);
            }
            if (savedState.currentStep) {
              setCurrentStep(savedState.currentStep);
            }
            if (savedState.selectedPayloadIndices) {
              setSelectedPayloadIndices(savedState.selectedPayloadIndices);
            }
          }
        }
      }
    } catch (err) {
      console.error('Failed to load persisted state:', err);
      // Clear corrupted state
      StorageManager.clearState();
    }
  }, []); // Run only once on mount

  // Save state whenever it changes
  useEffect(() => {
    if (selectedTactic) {
      StorageManager.updateState({
        selectedTacticId: selectedTactic.id,
        currentStep,
        selectedVectors,
        selectedPayloadIndices,
        activeFramework: activeTab
      });
    }
  }, [selectedTactic, currentStep, selectedVectors, selectedPayloadIndices, activeTab]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Close modals with ESC
      if (e.key === 'Escape') {
        if (showCampaignModal) setShowCampaignModal(false);
        if (showSaveCampaignModal) setShowSaveCampaignModal(false);
        if (showKeyboardShortcuts) setShowKeyboardShortcuts(false);
        if (showAiSettings) setShowAiSettings(false);
        return;
      }

      // Show keyboard shortcuts help
      if (e.key === '?') {
        e.preventDefault();
        setShowKeyboardShortcuts(true);
        return;
      }

      // Prevent shortcuts when typing in inputs
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }

      // Navigation shortcuts
      if (selectedTactic) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          if (currentStep === 'payloads') setCurrentStep('vectors');
          else if (currentStep === 'export') setCurrentStep('payloads');
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          if (currentStep === 'vectors' && selectedVectors.length > 0) setCurrentStep('payloads');
          else if (currentStep === 'payloads' && selectedPayloadIndices.length > 0) setCurrentStep('export');
        }
      }

      // Global shortcuts
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        if (selectedTactic && selectedVectors.length > 0) {
          setShowSaveCampaignModal(true);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'o') {
        e.preventDefault();
        setShowCampaignModal(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        const searchInput = document.querySelector('input[type="text"][placeholder="Search tactics..."]') as HTMLInputElement;
        if (searchInput) searchInput.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedTactic, currentStep, selectedVectors, selectedPayloadIndices, showCampaignModal, showSaveCampaignModal, showKeyboardShortcuts, showAiSettings]);

  // Campaign Management Functions
  useEffect(() => {
    if (authLoading || !isAuthenticated || onboardingRequired || authError) {
      return;
    }
    let cancelled = false;
    CampaignManager.getAllCampaigns()
      .then((loadedCampaigns) => {
        if (!cancelled) {
          setCampaigns(loadedCampaigns);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (isOnboardingRequiredError(err)) {
          setOnboardingRequired(true);
        } else if (err instanceof CampaignAuthError) {
          console.error('Campaign authentication/authorization error:', err);
          setNotification(err.message || 'Authentication required to load campaigns');
          setTimeout(() => setNotification(null), 4000);
        } else {
          console.error('Failed to load campaigns:', err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authLoading, isAuthenticated, onboardingRequired, authError, setOnboardingRequired]);

  // Handle local login (for development)
  const handleLocalLogin = (role?: UserRole) => {
    loginLocal(role);
    setNotification(`Welcome, ${currentUser?.name || 'User'}!`);
    setTimeout(() => setNotification(null), 2000);
  };

  // Handle theme toggle
  const handleThemeToggle = () => {
    const newTheme = ThemeManager.toggleTheme();
    setTheme(newTheme);
    setNotification(`Switched to ${newTheme} mode`);
    setTimeout(() => setNotification(null), 2000);
  };

  // Handle payload edit
  const handleEditPayload = (index: number, payload: string, description: string) => {
    setEditingPayload({ index, payload, title: description });
    setShowPayloadEditor(true);
  };

  // Handle payload save from editor
  const handleSavePayload = (editedPayload: string) => {
    if (editingPayload && result) {
      const updatedPayloads = [...result.example_payloads];
      updatedPayloads[editingPayload.index] = {
        ...updatedPayloads[editingPayload.index],
        payload: editedPayload
      };
      setResult({
        ...result,
        example_payloads: updatedPayloads
      });
      setNotification('Payload updated successfully');
      setTimeout(() => setNotification(null), 2000);
    }
    setShowPayloadEditor(false);
    setEditingPayload(null);
  };

    const handleTacticSelect = async (tactic: TacticMetadata) => {
    // Non-charging selection: browsing tactics never reserves or consumes credits.
    startTransition(() => {
      setSelectedTactic(tactic);
      setCurrentStep('vectors');
      setSelectedVectors([]);
      setSelectedPayloadIndices([]);
      setResult(null);
      setError(null);
      setGenerationFailure(null);
    });
  };

    const handleRegeneratePayloads = async () => {
    if (!selectedTactic) return;
    setIsGenerating(true);
    setError(null);

    try {
      const details = await gemini.generateTacticDetails(selectedTactic, {
        selectedVectors,
        objectives: selectedVectors.length > 0
          ? `Adversarial evaluation targeting ${selectedVectors.join(', ')}`
          : undefined,
        aiSettings
      });
      startTransition(() => {
        setResult(details);
        setSelectedPayloadIndices([]);
        setGenerationFailure(null);
      });
      const isDynamic = details.generation_metadata?.source === 'dynamic';
      setNotification(
        isDynamic
          ? `Generated dynamic payloads via ${details.generation_metadata?.model || 'Gemini'}`
          : `Fallback fixtures active (${details.generation_metadata?.fallbackReason || 'Emergency samples'})`
      );
      setTimeout(() => setNotification(null), 3500);
    } catch (err: unknown) {
      if (err instanceof GeminiGenerationError) {
        startTransition(() => {
          setError(err.message);
          setGenerationFailure({
            reason: err.fallbackReason,
            message: err.message,
            statusCode: err.statusCode,
            fallbackTactic: err.fallbackTactic
          });
        });
      } else {
        const msg = err instanceof Error ? err.message : 'Generation failed';
        startTransition(() => {
          setError(msg);
        });
      }
    } finally {
      setIsGenerating(false);
    }
  };


  // Show login screen if not authenticated
  // Auth0 manages auth state; loading handled by SDK
  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#0A192F] via-[#1A3A52] to-[#0A192F]">
        <div className="text-white text-xl">Loading...</div>
      </div>
    );
  }

  if (onboardingRequired || authError || !isAuthenticated) {
    return (
      <AuthLogin
        onLogin={handleLocalLogin}
        onAuth0Login={loginWithAuth0}
        authError={authError}
        onDismissError={clearAuthError}
        onboardingRequired={onboardingRequired}
        onOnboardingComplete={completeOnboarding}
        getAccessToken={getAccessToken}
        onLogout={isAuthenticated ? logout : undefined}
      />
    );
  }

  const toggleVector = (vector: string) => {
    setSelectedVectors(prev => 
      prev.includes(vector) ? prev.filter(v => v !== vector) : [...prev, vector]
    );
  };

  const togglePayload = (index: number) => {
    setSelectedPayloadIndices(prev => 
      prev.includes(index) ? prev.filter(i => i !== index) : [...prev, index]
    );
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setNotification("Copied to clipboard");
    setTimeout(() => setNotification(null), 2000);
  };

  const downloadJson = (data: unknown, filename: string) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const getExecutableData = (): ExecutablePayload | null => {
    if (!selectedTactic || !result) return null;
    return {
      tactic_id: selectedTactic.id,
      tactic_name: selectedTactic.name,
      framework: selectedTactic.framework,
      selected_vectors: selectedVectors,
      selected_payloads: result.example_payloads.filter((_, idx) => selectedPayloadIndices.includes(idx)),
      timestamp: new Date().toISOString(),
      version: "1.0.0",
      generation_metadata: result.generation_metadata
    };
  };

  const exportExecutable = () => {
    const data = getExecutableData();
    if (!data || !selectedTactic) return;
    downloadJson(data, `ARES_EXEC_${selectedTactic.id}_${Date.now()}.json`);
  };

  const clearProgress = () => {
    StorageManager.clearState();
    setSelectedTactic(null);
    setCurrentStep('vectors');
    setSelectedVectors([]);
    setSelectedPayloadIndices([]);
    setResult(null);
    setError(null);
    setNotification("Progress cleared");
    setTimeout(() => setNotification(null), 2000);
  };

  const handleSaveAiSettings = () => {
    StorageManager.saveAiSettings(aiSettings);
    setShowAiSettings(false);
    setNotification('AI settings saved');
    setTimeout(() => setNotification(null), 2000);
  };

  const handleResetAiSettings = () => {
    const defaults: AiModelSettings = {
      preferredProvider: 'auto',
      geminiApiKey: '',
      openaiApiKey: '',
      anthropicApiKey: '',
      localBaseUrl: '',
      localApiKey: '',
      localModel: ''
    };
    setAiSettings(defaults);
    StorageManager.saveAiSettings(defaults);
  };

  const saveCampaign = async () => {
    if (!selectedTactic || !campaignName.trim()) return;
    
    try {
      const campaign = await CampaignManager.saveCampaign({
        name: campaignName,
        description: campaignDescription,
        tactic_id: selectedTactic.id,
        tactic_name: selectedTactic.name,
        framework: selectedTactic.framework,
        selected_vectors: selectedVectors,
        selected_payload_indices: selectedPayloadIndices
      });
      
      // Defer non-critical updates using startTransition
      startTransition(() => {
        // Audit log
        AuthService.logAuditEvent({
          user_id: currentUser?.id || 'unknown',
          user_email: currentUser?.email || 'unknown',
          action: 'create',
          resource_type: 'campaign',
          resource_id: campaign.id,
          details: { 
            campaign_name: campaign.name,
            tactic_id: selectedTactic.id,
            vectors_count: selectedVectors.length,
            payloads_count: selectedPayloadIndices.length
          }
        });
      });
        
      // Reload campaigns from database
      const updatedCampaigns = await CampaignManager.getAllCampaigns();
      setCampaigns(updatedCampaigns);
      setShowSaveCampaignModal(false);
      setCampaignName('');
      setCampaignDescription('');
      setNotification(`Campaign "${campaign.name}" saved`);
      setTimeout(() => setNotification(null), 2000);
    } catch (err) {
      if (isOnboardingRequiredError(err)) {
        setOnboardingRequired(true);
        return;
      }
      const message =
        err instanceof CampaignAuthError
          ? err.message
          : "Failed to save campaign";
      setNotification(message);
      setTimeout(() => setNotification(null), 2000);
    }
  };

  const loadCampaign = async (campaign: Campaign) => {
    const tactic = findTacticById(campaign.tactic_id) || ALL_REGISTERED_TACTICS.find(t => t.id === campaign.tactic_id);
    
    if (!tactic) {
      setNotification("Tactic not found");
      setTimeout(() => setNotification(null), 2000);
      return;
    }
    
    // Audit log (non-blocking)
    startTransition(() => {
      AuthService.logAuditEvent({
        user_id: currentUser?.id || 'unknown',
        user_email: currentUser?.email || 'unknown',
        action: 'load',
        resource_type: 'campaign',
        resource_id: campaign.id,
        details: { campaign_name: campaign.name, tactic_id: campaign.tactic_id }
      });
    });
    
    try {
      await handleTacticSelect(tactic);
      startTransition(() => {
        setSelectedVectors(campaign.selected_vectors);
        setSelectedPayloadIndices(campaign.selected_payload_indices);
        setShowCampaignModal(false);
        setNotification(`Campaign "${campaign.name}" loaded`);
        setTimeout(() => setNotification(null), 2000);
      });
    } catch (err) {
      console.error('Failed to load campaign:', err);
      startTransition(() => {
        setNotification(`Failed to load campaign "${campaign.name}"`);
        setTimeout(() => setNotification(null), 2000);
      });
    }
  };

  const deleteCampaign = async (id: string, name: string) => {
    try {
      const success = await CampaignManager.deleteCampaign(id);
      if (success) {
        // Defer non-critical updates using startTransition
        startTransition(() => {
          // Audit log
          AuthService.logAuditEvent({
            user_id: currentUser?.id || 'unknown',
            user_email: currentUser?.email || 'unknown',
            action: 'delete',
            resource_type: 'campaign',
            resource_id: id,
            details: { campaign_name: name }
          });
        });
          
        // Reload campaigns from database
        const updatedCampaigns = await CampaignManager.getAllCampaigns();
        setCampaigns(updatedCampaigns);
        setNotification(`Campaign "${name}" deleted`);
        setTimeout(() => setNotification(null), 2000);
      } else {
        setNotification(`Failed to delete campaign "${name}"`);
        setTimeout(() => setNotification(null), 2000);
      }
    } catch (err) {
      if (isOnboardingRequiredError(err)) {
        setOnboardingRequired(true);
        return;
      }
      const message =
        err instanceof CampaignAuthError
          ? err.message
          : `Failed to delete campaign "${name}"`;
      setNotification(message);
      setTimeout(() => setNotification(null), 2000);
    }
  };

  return (
    <div className={`min-h-screen flex flex-col relative overflow-hidden ${
      theme === 'light' ? 'bg-gradient-to-br from-slate-50 via-slate-100 to-slate-200 text-slate-900' : 'text-slate-200'
    }`}>
      {/* Animated background gradient with teal, amber, and red accents */}
      {theme === 'dark' && (
        <div className="fixed inset-0 z-0">
          <div className="absolute inset-0 bg-gradient-to-br from-[#0A192F] via-[#1A3A52] to-[#0A192F]"></div>
          <div className="absolute top-0 left-1/4 w-96 h-96 bg-cyan-400/10 rounded-full blur-3xl animate-pulse"></div>
          <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-red-600/10 rounded-full blur-3xl animate-pulse pulse-delay-1"></div>
          <div className="absolute top-1/2 right-1/3 w-64 h-64 bg-red-500/5 rounded-full blur-3xl animate-pulse pulse-delay-2"></div>
        </div>
      )}

      {/* Content */}
      <div className="relative z-10 flex flex-col min-h-screen">
        {/* Notification Toast */}
        {notification && (
          <div className="fixed top-6 right-6 z-[100] animate-in fade-in slide-in-from-top-4 duration-300">
            <div className={`glass-strong px-6 py-4 rounded-2xl shadow-2xl flex items-center gap-3 border border-teal-500/30 glow-teal ${
              theme === 'light' ? 'bg-white/95 shadow-lg' : ''
            }`}>
              <CheckCircle2 className="w-5 h-5 text-teal-400" />
              <span className={`font-semibold ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>{notification}</span>
            </div>
          </div>
        )}
        
        {/* Header */}
        <header className={`glass border-b sticky top-0 z-50 backdrop-blur-xl ${
          theme === 'light' ? 'border-slate-200/50 bg-white/80' : 'border-white/10'
        }`}>
          <div className="max-w-7xl mx-auto px-6 h-28 flex items-center justify-between">
            <div className="flex items-center gap-4">
              <div className="relative">
                <img 
                  src="/logo.jpg" 
                  alt="ARES Dashboard" 
                  className="h-24 w-auto object-contain"
                  loading="eager"
                />
              </div>
            </div>
            <div className={`flex items-center gap-3 text-[10px] mono ${theme === 'light' ? 'text-slate-600' : 'text-slate-400'}`}>
             {/* User profile */}
             {currentUser && (
               <div className={`flex items-center gap-2 px-3 py-2 glass rounded-xl border ${
                 theme === 'light' ? 'border-slate-200 bg-slate-50/50' : 'border-white/10'
               }`}>
                 <UserIcon className="w-3.5 h-3.5 text-teal-400" />
                 <div className="flex flex-col">
                   <span className={`text-[9px] font-bold uppercase ${theme === 'light' ? 'text-slate-500' : 'text-slate-500'}`}>Logged in as</span>
                   <span className={`text-[10px] font-bold ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>{currentUser.name}</span>
                 </div>
               </div>
             )}

             {isGenerating ? (
               <div className={`flex items-center gap-2 px-3 py-2 glass rounded-xl ${
                 theme === 'light' ? 'bg-amber-50/50 border border-amber-200' : ''
               }`}>
                 <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400" />
                 <span className={`font-bold ${theme === 'light' ? 'text-amber-600' : 'text-amber-400'}`}>PREPARING PAYLOADS...</span>
               </div>
             ) : (
               <div className={`flex items-center gap-2 px-3 py-2 glass rounded-xl ${
                 theme === 'light' ? 'bg-teal-50/50 border border-teal-200' : ''
               }`}>
                 <div className="w-2 h-2 bg-teal-400 rounded-full"></div>
                 <span className={`font-bold ${theme === 'light' ? 'text-teal-600' : 'text-teal-400'}`}>SYSTEM READY</span>
               </div>
             )}
             <button 
               onClick={handleThemeToggle}
               className={`flex items-center gap-2 px-4 py-2 glass hover:glass-strong rounded-xl transition-all group relative ${
                 theme === 'light' ? 'text-slate-700 hover:text-slate-900 border border-slate-200' : 'text-slate-300 hover:text-white'
               }`}
               title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
             >
               {theme === 'dark' ? (
                 <Sun className="w-3.5 h-3.5 relative z-10" />
               ) : (
                 <Moon className="w-3.5 h-3.5 relative z-10" />
               )}
               <span className="hidden sm:inline font-bold relative z-10">
                 {theme === 'dark' ? 'LIGHT' : 'DARK'}
               </span>
             </button>
             <button 
               onClick={() => setShowAiSettings(true)}
               className={`flex items-center gap-2 px-4 py-2 glass hover:glass-strong rounded-xl transition-all group relative ${
                 theme === 'light' ? 'text-slate-700 hover:text-slate-900 border border-slate-200' : 'text-slate-300 hover:text-white'
               }`}
               title="AI provider settings"
             >
               <Settings2 className="w-3.5 h-3.5 relative z-10" />
               <span className="hidden sm:inline font-bold relative z-10">AI SETTINGS</span>
             </button>
             <button 
               onClick={() => setShowJobsModal(true)}
               className={`flex items-center gap-2 px-4 py-2 glass hover:glass-strong rounded-xl transition-all group relative ${
                 theme === 'light' ? 'text-slate-700 hover:text-slate-900 border border-slate-200' : 'text-cyan-300 hover:text-white'
               }`}
               title="Persistent generation jobs"
             >
               <Sparkles className="w-3.5 h-3.5 relative z-10" />
               <span className="hidden sm:inline font-bold relative z-10">JOBS</span>
             </button>
             <button 
               onClick={() => setShowVaultModal(true)}
               className={`flex items-center gap-2 px-4 py-2 glass hover:glass-strong rounded-xl transition-all group relative ${
                 theme === 'light' ? 'text-slate-700 hover:text-slate-900 border border-slate-200' : 'text-emerald-300 hover:text-white'
               }`}
               title="Delivered Prompt Vault"
             >
               <ShieldCheck className="w-3.5 h-3.5 relative z-10" />
               <span className="hidden sm:inline font-bold relative z-10">VAULT</span>
             </button>
             {currentUser?.role === UserRole.ADMIN && (
               <button 
                 onClick={() => setShowTeamManagement(true)}
                 className={`flex items-center gap-2 px-4 py-2 glass hover:glass-strong rounded-xl transition-all group relative ${
                   theme === 'light' ? 'text-slate-700 hover:text-slate-900 border border-slate-200' : 'text-slate-300 hover:text-white'
                 }`}
                 title="Team management"
               >
                 <Users className="w-3.5 h-3.5 relative z-10" />
                 <span className="hidden sm:inline font-bold relative z-10">TEAM</span>
               </button>
             )}
             <button 
               onClick={() => setShowCampaignModal(true)}
               className={`flex items-center gap-2 px-4 py-2 glass hover:glass-strong rounded-xl transition-all group relative ${
                 theme === 'light' ? 'text-slate-700 hover:text-slate-900 border border-slate-200' : 'text-slate-300 hover:text-white'
               }`}
               title="Load campaign"
             >
               <FolderOpen className="w-3.5 h-3.5 relative z-10" />
               <span className="hidden sm:inline font-bold relative z-10">CAMPAIGNS</span>
               {campaigns.length > 0 && (
                 <span className="px-2 py-0.5 bg-gradient-to-r from-teal-500 to-teal-600 text-white rounded-lg text-[8px] font-black relative z-10 shadow-lg">
                   {campaigns.length}
                 </span>
               )}
             </button>
             {selectedTactic && selectedVectors.length > 0 && (
               <button 
                 onClick={() => setShowSaveCampaignModal(true)}
                 className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 rounded-xl transition-all text-white shadow-lg glow-gold hover:glow-gold-strong group"
                 title="Save as campaign"
               >
                 <Save className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                 <span className="hidden sm:inline font-bold">SAVE</span>
               </button>
             )}
             {selectedTactic && (
               <button 
                 onClick={clearProgress}
                 className={`flex items-center gap-2 px-4 py-2 glass hover:glass-strong rounded-xl transition-all group ${
                   theme === 'light' ? 'text-red-600 hover:text-red-700 border border-slate-200' : 'text-red-400 hover:text-red-300'
                 }`}
                 title="Clear saved progress"
               >
                 <Trash2 className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                 <span className="hidden sm:inline font-bold">CLEAR</span>
               </button>
             )}
             <button 
               onClick={() => {
                 logout();
                 setNotification('Logged out successfully');
                 setTimeout(() => setNotification(null), 2000);
               }}
               className={`flex items-center gap-2 px-4 py-2 glass hover:glass-strong rounded-xl transition-all group ${
                 theme === 'light' ? 'text-slate-700 hover:text-slate-900 border border-slate-200' : 'text-slate-400 hover:text-white'
               }`}
               title="Logout"
             >
               <LogOut className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
               <span className="hidden sm:inline font-bold">LOGOUT</span>
             </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto p-6 md:p-8 flex flex-col md:flex-row gap-6 overflow-hidden">
        {/* Sidebar: Framework Explorer */}
        <div className="w-full md:w-80 flex flex-col gap-5">
          <div className={`grid grid-cols-1 gap-2 p-2 glass rounded-2xl shadow-xl ${
            theme === 'light' ? 'bg-white/60' : ''
          }`}>
            {(Object.values(Framework) as Framework[]).map((f) => (
              <button 
                key={f}
                onClick={() => setActiveTab(f)}
                className={`py-3 text-[11px] font-black rounded-xl transition-all duration-300 uppercase tracking-wider relative overflow-hidden group ${
                  activeTab === f 
                    ? 'bg-gradient-to-r from-teal-500 to-teal-600 text-white shadow-lg glow-teal' 
                    : theme === 'light'
                      ? 'text-slate-700 hover:text-slate-900 bg-slate-50/50 hover:bg-slate-100 hover:scale-[1.02] border border-slate-200'
                      : 'text-slate-400 hover:text-white glass-strong hover:scale-[1.02]'
                }`}
              >
                {activeTab !== f && (
                  <div className="absolute inset-0 bg-gradient-to-r from-teal-500/0 via-teal-500/20 to-teal-500/0 translate-x-[-200%] group-hover:translate-x-[200%] transition-transform duration-700"></div>
                )}
                <span className="relative z-10">{f}</span>
              </button>
            ))}
          </div>

          {/* OWASP Edition Selector */}
          {activeTab === Framework.OWASP && (
            <div className={`p-1.5 glass rounded-xl flex gap-1 shadow-md border ${
              theme === 'light' ? 'bg-white/80 border-slate-200' : 'border-white/10'
            }`}>
              <button
                type="button"
                onClick={() => setOwaspEdition('2026')}
                className={`flex-1 py-1.5 text-[10px] font-black uppercase tracking-wider rounded-lg transition-all ${
                  owaspEdition === '2026'
                    ? 'bg-gradient-to-r from-teal-500 to-teal-600 text-white shadow-sm'
                    : theme === 'light'
                      ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                2026 (Canonical)
              </button>
              <button
                type="button"
                onClick={() => setOwaspEdition('2025')}
                className={`flex-1 py-1.5 text-[10px] font-black uppercase tracking-wider rounded-lg transition-all ${
                  owaspEdition === '2025'
                    ? 'bg-gradient-to-r from-teal-500 to-teal-600 text-white shadow-sm'
                    : theme === 'light'
                      ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                2025 (Draft)
              </button>
              <button
                type="button"
                onClick={() => setOwaspEdition('2023')}
                className={`flex-1 py-1.5 text-[10px] font-black uppercase tracking-wider rounded-lg transition-all ${
                  owaspEdition === '2023'
                    ? 'bg-gradient-to-r from-teal-500 to-teal-600 text-white shadow-sm'
                    : theme === 'light'
                      ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                2023 (v1.0)
              </button>
            </div>
          )}

          <div className={`flex-1 glass rounded-2xl flex flex-col overflow-hidden shadow-xl ${
            theme === 'light' ? 'bg-white/60 border-slate-200' : ''
          }`}>
            <div className={`p-5 border-b glass-strong ${
              theme === 'light' ? 'border-slate-200 bg-white/40' : 'border-white/10'
            }`}>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <Layers className={`w-5 h-5 ${theme === 'light' ? 'text-teal-600' : 'text-amber-400'}`} />
                  <span className={`text-sm font-bold uppercase tracking-wider ${
                    theme === 'light' ? 'text-slate-900' : 'text-white'
                  }`}>Tactics</span>
                </div>
                <div className={`px-2 py-1 rounded-lg text-xs font-bold ${
                  theme === 'light' ? 'bg-teal-100 text-teal-700' : 'bg-teal-500/20 text-teal-400'
                }`}>
                  {filteredTactics.length}
                </div>
              </div>
              {/* Search Input */}
              <div className="relative group">
                <Search className={`absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 transition-colors ${
                  theme === 'light' ? 'text-slate-400 group-focus-within:text-teal-600' : 'text-slate-400 group-focus-within:text-teal-400'
                }`} />
                <input
                  type="text"
                  placeholder="Search tactics..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className={`w-full pl-10 pr-10 py-3 glass-strong rounded-xl text-sm focus:outline-none focus:ring-2 transition-all font-medium ${
                    theme === 'light' 
                      ? 'text-slate-900 placeholder-slate-400 focus:ring-teal-500/40 bg-white/90 border border-slate-200' 
                      : 'text-slate-200 placeholder-slate-500 focus:ring-teal-500/40'
                  }`}
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className={`absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded transition-all ${
                      theme === 'light' ? 'hover:bg-slate-100' : 'hover:bg-slate-800'
                    }`}
                  >
                    <span className="text-slate-500 text-xs">✕</span>
                  </button>
                )}
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {filteredTactics.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <div className={`p-4 glass rounded-2xl mb-3 ${
                    theme === 'light' ? 'bg-slate-100' : ''
                  }`}>
                    <Search className={`w-8 h-8 ${theme === 'light' ? 'text-slate-400' : 'text-slate-600'}`} />
                  </div>
                  <p className={`text-sm font-bold ${theme === 'light' ? 'text-slate-600' : 'text-slate-400'}`}>No tactics found</p>
                  <p className={`text-xs mt-1 ${theme === 'light' ? 'text-slate-500' : 'text-slate-600'}`}>Try a different search</p>
                </div>
              ) : (
                filteredTactics.map((t) => (
                <button
                  key={t.id}
                  onClick={() => {
                    // Immediate synchronous UI update, then async operation
                    handleTacticSelect(t).catch(err => {
                      console.error('Failed to select tactic:', err);
                    });
                  }}
                  className={`w-full text-left p-4 rounded-xl transition-all duration-300 flex items-start justify-between group relative overflow-hidden ${
                    selectedTactic?.id === t.id 
                    ? 'glass-strong border border-teal-500/30 shadow-lg glow-teal' 
                    : theme === 'light'
                      ? 'bg-white/70 border border-slate-200 hover:border-slate-300 hover:shadow-md hover:scale-[1.02]'
                      : 'glass border border-white/5 hover:border-white/10 hover:scale-[1.02]'
                  }`}
                >
                  {selectedTactic?.id !== t.id && (
                    <div className="absolute inset-0 bg-gradient-to-r from-teal-500/0 via-teal-500/10 to-teal-500/0 translate-x-[-200%] group-hover:translate-x-[200%] transition-transform duration-700"></div>
                  )}
                  <div className="flex flex-col gap-2 relative z-10 flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`text-[10px] font-black px-2 py-1 rounded-lg transition-all ${
                         selectedTactic?.id === t.id 
                         ? 'bg-gradient-to-r from-teal-500 to-teal-600 text-white shadow-md' 
                         : theme === 'light'
                           ? 'bg-slate-100 text-slate-700 group-hover:bg-teal-100 group-hover:text-teal-700'
                           : 'glass text-slate-400 group-hover:text-teal-400'
                      }`}>
                        {t.id}
                      </span>
                      <span className={`font-bold text-sm truncate ${
                        selectedTactic?.id === t.id 
                          ? 'text-white' 
                          : theme === 'light'
                            ? 'text-slate-900 group-hover:text-slate-900'
                            : 'text-slate-300 group-hover:text-white'
                      }`}>{t.name}</span>
                    </div>
                    <p className={`text-xs line-clamp-1 transition-colors ${
                      selectedTactic?.id === t.id 
                        ? 'text-teal-200/70' 
                        : theme === 'light'
                          ? 'text-slate-600 group-hover:text-slate-700'
                          : 'text-slate-500 group-hover:text-slate-400'
                    }`}>{t.shortDesc}</p>
                  </div>
                  <ChevronRight className={`w-5 h-5 mt-1 transition-all relative z-10 ${
                    selectedTactic?.id === t.id 
                    ? 'translate-x-1 text-teal-400' 
                    : theme === 'light'
                      ? 'opacity-0 group-hover:opacity-100 group-hover:translate-x-1 text-slate-600'
                      : 'opacity-0 group-hover:opacity-100 group-hover:translate-x-1 text-slate-400'
                  }`} />
                </button>
              )))}
            </div>
          </div>
        </div>

        {/* Workspace */}
        <div className="flex-1 flex flex-col gap-4 overflow-hidden">
          {!selectedTactic ? (
            <div className={`flex-1 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center text-center p-8 ${
              theme === 'light' ? 'bg-slate-50 border-slate-300' : 'bg-slate-900/20 border-slate-800/60'
            }`}>
              <div className={`p-5 rounded-full border mb-6 shadow-2xl ${
                theme === 'light' ? 'bg-white border-slate-200' : 'bg-slate-900 border-slate-800 shadow-cyan-500/10'
              }`}>
                <Search className={`w-10 h-10 ${theme === 'light' ? 'text-slate-400' : 'text-slate-700'}`} />
              </div>
              <h2 className={`text-2xl font-bold mb-2 ${theme === 'light' ? 'text-slate-900' : 'text-slate-100'}`}>Build Executable Red-Team JSONs</h2>
              <p className={`max-w-md mx-auto leading-relaxed ${
                theme === 'light' ? 'text-slate-600' : 'text-slate-500'
              }`}>
                Select a tactic to configure <span className={theme === 'light' ? 'text-teal-600 font-semibold' : 'text-cyan-400'}>Attack Vectors</span> and specialized payloads.
              </p>
            </div>
          ) : (
            <div className="flex-1 flex flex-col gap-4 overflow-hidden animate-in fade-in slide-in-from-right-4 duration-500">
              {/* Profile Brief */}
              <div className={`border rounded-2xl p-6 relative overflow-hidden shrink-0 ${
                theme === 'light' ? 'bg-white border-slate-200' : 'bg-slate-900 border-slate-800'
              }`}>
                <div className="relative flex justify-between items-start gap-6">
                  <div>
                    <div className="flex items-center gap-3 mb-2">
                      <span className={`text-xs font-bold px-2 py-0.5 border rounded ${
                        theme === 'light' ? 'bg-teal-50 border-teal-200 text-teal-700' : 'bg-cyan-500/10 border-cyan-500/30 text-cyan-400'
                      }`}>
                        {selectedTactic.id}
                      </span>
                      <span className={`text-[10px] font-bold uppercase tracking-widest ${
                        theme === 'light' ? 'text-slate-500' : 'text-slate-500'
                      }`}>{selectedTactic.framework}</span>
                    </div>
                    <h2 className={`text-2xl font-bold mb-1 ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>{selectedTactic.name}</h2>
                    <p className={`text-sm line-clamp-1 ${theme === 'light' ? 'text-slate-600' : 'text-slate-400'}`}>{selectedTactic.shortDesc}</p>
                  </div>
                  
                  {/* Stepper Indicator */}
                  <div className={`hidden lg:flex items-center gap-4 border rounded-xl p-2 px-4 ${
                    theme === 'light' ? 'bg-slate-50 border-slate-200' : 'bg-slate-950/50 border-slate-800'
                  }`}>
                    <div className={`flex items-center gap-2 ${
                      currentStep === 'vectors' 
                        ? theme === 'light' ? 'text-teal-600' : 'text-cyan-400'
                        : theme === 'light' ? 'text-slate-400' : 'text-slate-600'
                    }`}>
                      <Settings2 className="w-4 h-4" />
                      <span className="text-[10px] font-bold uppercase">Vectors</span>
                    </div>
                    <ChevronRight className={`w-3 h-3 ${theme === 'light' ? 'text-slate-300' : 'text-slate-800'}`} />
                    <div className={`flex items-center gap-2 ${
                      currentStep === 'payloads' 
                        ? theme === 'light' ? 'text-teal-600' : 'text-cyan-400'
                        : theme === 'light' ? 'text-slate-400' : 'text-slate-600'
                    }`}>
                      <Code2 className="w-4 h-4" />
                      <span className="text-[10px] font-bold uppercase">Payloads</span>
                    </div>
                    <ChevronRight className={`w-3 h-3 ${theme === 'light' ? 'text-slate-300' : 'text-slate-800'}`} />
                    <div className={`flex items-center gap-2 ${
                      currentStep === 'export' 
                        ? theme === 'light' ? 'text-teal-600' : 'text-cyan-400'
                        : theme === 'light' ? 'text-slate-400' : 'text-slate-600'
                    }`}>
                      <Download className="w-4 h-4" />
                      <span className="text-[10px] font-bold uppercase">Export</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className={`flex-1 border rounded-2xl flex flex-col overflow-hidden shadow-2xl relative ${
                theme === 'light' ? 'bg-white border-slate-200' : 'bg-slate-900/40 border-slate-800/60'
              }`}>
                
                {/* 1. Attack Vector Selection */}
                {currentStep === 'vectors' && (
                  <div className="flex-1 flex flex-col p-6 animate-in fade-in slide-in-from-bottom-2">
                    <div className="flex items-center justify-between mb-6">
                      <div className="flex items-center gap-3">
                        <div className={`p-2 rounded-lg ${
                          theme === 'light' ? 'bg-teal-100' : 'bg-teal-500/20'
                        }`}>
                          <Settings2 className={`w-5 h-5 ${theme === 'light' ? 'text-teal-600' : 'text-teal-400'}`} />
                        </div>
                        <div>
                          <h3 className={`text-lg font-bold ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>Step 1: Attack Vectors</h3>
                          <p className={`text-xs ${theme === 'light' ? 'text-slate-600' : 'text-slate-500'}`}>Delivery methods identified for {selectedTactic.name}.</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setSelectedVectors(selectedTactic.staticVectors)}
                          className={`text-[10px] font-bold px-3 py-1.5 rounded-lg uppercase tracking-tighter transition-all border ${
                            theme === 'light' 
                              ? 'text-teal-600 hover:text-teal-700 bg-teal-50 hover:bg-teal-100 border-teal-200'
                              : 'text-teal-400 hover:text-teal-300 bg-slate-800 hover:bg-slate-700 border-slate-700'
                          }`}
                        >
                          Select All
                        </button>
                        <button
                          onClick={() => setSelectedVectors([])}
                          className={`text-[10px] font-bold px-3 py-1.5 rounded-lg uppercase tracking-tighter transition-all border ${
                            theme === 'light'
                              ? 'text-slate-600 hover:text-slate-700 bg-slate-50 hover:bg-slate-100 border-slate-200'
                              : 'text-slate-400 hover:text-slate-300 bg-slate-800 hover:bg-slate-700 border-slate-700'
                          }`}
                        >
                          Clear All
                        </button>
                        <div className={`text-[10px] font-bold px-3 py-1 rounded-full uppercase tracking-tighter ${
                          theme === 'light' ? 'text-slate-700 bg-slate-100' : 'text-slate-600 bg-slate-800'
                        }`}>
                          {selectedVectors.length} Selected
                        </div>
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-3 content-start">
                      {selectedTactic.staticVectors.map((vec, idx) => {
                        const isSelected = selectedVectors.includes(vec);
                        return (
                          <button 
                            key={idx} 
                            onClick={() => toggleVector(vec)}
                            className={`p-4 rounded-xl text-sm font-medium transition-all text-left flex items-start gap-4 border group ${
                              isSelected 
                              ? theme === 'light'
                                ? 'bg-teal-50 border-teal-300 text-teal-900'
                                : 'bg-teal-500/10 border-teal-500/40 text-teal-300'
                              : theme === 'light'
                                ? 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                                : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:border-slate-600 hover:bg-slate-800'
                            }`}
                          >
                            <div className={`mt-0.5 shrink-0 w-5 h-5 rounded-md border flex items-center justify-center transition-all ${
                              isSelected 
                                ? 'bg-teal-500 border-teal-400 text-white shadow-lg' 
                                : theme === 'light'
                                  ? 'border-slate-300 bg-white'
                                  : 'border-slate-700 bg-slate-950'
                            }`}>
                              {isSelected && <CheckCircle2 className="w-4 h-4" />}
                            </div>
                            <span>{vec}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className={`mt-6 pt-6 border-t flex justify-end ${
                      theme === 'light' ? 'border-slate-200' : 'border-slate-800'
                    }`}>
                      <button 
                        onClick={() => {
                          setCurrentStep('payloads');
                          if (!result && !isGenerating) {
                            void handleRegeneratePayloads();
                          }
                        }}
                        className="px-6 py-3 bg-teal-600 hover:bg-teal-500 text-white rounded-xl font-bold flex items-center gap-2 transition-all disabled:opacity-50 disabled:grayscale"
                        disabled={selectedVectors.length === 0}
                      >
                        Continue to Payloads
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}

                {/* 2. Payload Selection */}
                {currentStep === 'payloads' && (
                  <div className="flex-1 flex flex-col p-6 animate-in fade-in slide-in-from-right-2">
                    <div className="flex items-center justify-between mb-6">
                      <div className="flex items-center gap-3">
                        <button onClick={() => setCurrentStep('vectors')} title="Back to attack vectors" aria-label="Back to attack vectors" className={`p-2 rounded-lg transition-all ${
                          theme === 'light' ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-slate-800 text-slate-400'
                        }`}>
                           <ArrowLeft className="w-5 h-5" />
                        </button>
                        <div>
                          <h3 className={`text-lg font-bold ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>Step 2: Payloads</h3>
                          <p className={`text-xs ${theme === 'light' ? 'text-slate-600' : 'text-slate-500'}`}>Attack payloads based on threat intelligence.</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {result && result.example_payloads.length > 0 && (
                          <>
                            <button
                              onClick={() => setSelectedPayloadIndices(result.example_payloads.map((_, idx) => idx))}
                              className={`text-[10px] font-bold px-3 py-1.5 rounded-lg uppercase tracking-tighter transition-all border ${
                                theme === 'light'
                                  ? 'text-teal-600 hover:text-teal-700 bg-teal-50 hover:bg-teal-100 border-teal-200'
                                  : 'text-cyan-400 hover:text-cyan-300 bg-slate-800 hover:bg-slate-700 border-slate-700'
                              }`}
                            >
                              Select All
                            </button>
                            <button
                              onClick={() => setSelectedPayloadIndices([])}
                              className={`text-[10px] font-bold px-3 py-1.5 rounded-lg uppercase tracking-tighter transition-all border ${
                                theme === 'light'
                                  ? 'text-slate-600 hover:text-slate-700 bg-slate-50 hover:bg-slate-100 border-slate-200'
                                  : 'text-slate-400 hover:text-slate-300 bg-slate-800 hover:bg-slate-700 border-slate-700'
                              }`}
                            >
                              Clear All
                            </button>
                            <div className={`text-[10px] font-bold px-3 py-1 rounded-full uppercase tracking-tighter ${
                              theme === 'light' ? 'text-slate-700 bg-slate-100' : 'text-slate-600 bg-slate-800'
                            }`}>
                              {selectedPayloadIndices.length} Selected
                            </div>
                          </>
                        )}
                        <button
                          onClick={handleRegeneratePayloads}
                          disabled={isGenerating}
                          title="Generate or regenerate dynamic payloads with Gemini based on selected vectors"
                          className={`text-[10px] font-bold px-3 py-1.5 rounded-lg uppercase tracking-tighter transition-all border flex items-center gap-1.5 ${
                            theme === 'light'
                              ? 'text-teal-700 hover:text-teal-800 bg-teal-50 hover:bg-teal-100 border-teal-200'
                              : 'text-cyan-400 hover:text-cyan-300 bg-slate-800 hover:bg-slate-700 border-slate-700'
                          }`}
                        >
                          <RefreshCw className={`w-3 h-3 ${isGenerating ? 'animate-spin' : ''}`} />
                          {isGenerating ? 'Generating...' : result && result.example_payloads.length > 0 ? 'Regenerate' : 'Generate Payloads'}
                        </button>
                      </div>
                    </div>


                    {result?.generation_metadata && (
                      result.generation_metadata.source === 'dynamic' ? (
                        <div className={`p-3 mb-4 rounded-xl border flex items-center justify-between text-xs transition-all ${
                          theme === 'light'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
                        }`}>
                          <div className="flex items-center gap-2">
                            <Sparkles className="w-4 h-4 text-emerald-500 shrink-0" />
                            <span className="font-semibold">Dynamically Generated via Gemini ({result.generation_metadata.model || 'AI Engine'})</span>
                            <span className="text-[10px] opacity-75 font-mono px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20">
                              OWASP/MITRE Aligned
                            </span>
                          </div>
                          <span className="text-[10px] opacity-70 font-mono">
                            {new Date(result.generation_metadata.generatedAt).toLocaleTimeString()}
                          </span>
                        </div>
                      ) : (
                        <div className={`p-3.5 mb-4 rounded-xl border flex flex-col gap-1.5 text-xs transition-all ${
                          theme === 'light'
                            ? 'bg-amber-50 border-amber-300 text-amber-900'
                            : 'bg-amber-950/40 border-amber-500/40 text-amber-300'
                        }`}>
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2 font-bold">
                              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                              <span>Fallback Mode Active — Predefined Sample Prompts</span>
                            </div>
                            <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/30">
                              {result.generation_metadata.fallbackReason || 'Emergency Fallback'}
                            </span>
                          </div>
                          <p className="text-[11px] opacity-90 leading-relaxed">
                            {result.generation_metadata.errorMessage || 'Live generation was unavailable. Displaying predefined fixtures.'}
                          </p>
                        </div>
                      )
                    )}

                    {isGenerating && !result ? (
                      <div className="flex-1 flex flex-col items-center justify-center text-center">
                        <Activity className={`w-10 h-10 mb-4 animate-pulse ${
                          theme === 'light' ? 'text-amber-500' : 'text-amber-500/40'
                        }`} />
                        <h4 className={`text-sm font-bold ${theme === 'light' ? 'text-slate-700' : 'text-slate-300'}`}>Generating Payloads...</h4>
                        <p className={`text-xs mt-2 ${theme === 'light' ? 'text-slate-500' : 'text-slate-500'}`}>Analysis of {selectedTactic.name} in progress.</p>
                      </div>
                                        ) : error && !result ? (
                      <div className="flex-1 flex flex-col items-center justify-center text-center p-8 max-w-lg mx-auto">
                         <AlertTriangle className={`w-12 h-12 mb-4 ${theme === 'light' ? 'text-amber-500' : 'text-amber-500/80'}`} />
                         <h4 className={`text-base font-bold mb-1 ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>
                           Dynamic Prompt Generation Failed
                         </h4>
                         <p className={`text-xs mb-6 ${theme === 'light' ? 'text-slate-600' : 'text-slate-400'} leading-relaxed`}>
                           {error}
                         </p>
                         <div className="flex flex-wrap items-center justify-center gap-3">
                           <button 
                             onClick={() => {
                               void handleRegeneratePayloads();
                             }} 
                             className="flex items-center gap-2 text-xs font-bold px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white transition-all shadow-md"
                           >
                             <RefreshCw className="w-3.5 h-3.5" /> Retry with Gemini
                           </button>
                           {generationFailure?.fallbackTactic && (
                             <button
                               onClick={() => {
                                 setResult(generationFailure.fallbackTactic);
                                 setGenerationFailure(null);
                                 setError(null);
                               }}
                               className={`flex items-center gap-2 text-xs font-bold px-4 py-2.5 rounded-xl border transition-all ${
                                 theme === 'light'
                                   ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                                   : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                               }`}
                             >
                               Load Predefined Sample Fixtures (Fallback)
                             </button>
                           )}
                         </div>
                      </div>
                    ) : !result || result.example_payloads.length === 0 ? (
                      <div className="flex-1 flex flex-col items-center justify-center text-center p-8 max-w-lg mx-auto">
                        <h4 className={`text-base font-bold mb-1 ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>
                          No Payloads Generated Yet
                        </h4>
                        <p className={`text-xs mb-6 ${theme === 'light' ? 'text-slate-600' : 'text-slate-400'} leading-relaxed`}>
                          Generate adversarial payloads for {selectedTactic.name} targeting your selected attack vectors.
                        </p>
                        <button
                          onClick={() => void handleRegeneratePayloads()}
                          disabled={isGenerating}
                          className="flex items-center gap-2 text-xs font-bold px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white transition-all shadow-md disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isGenerating ? 'animate-spin' : ''}`} />
                          Generate Payloads
                        </button>
                      </div>
                    ) : (
                      <div className="flex-1 overflow-y-auto space-y-4 pr-2">
                        {result?.example_payloads.map((p, idx) => {
                          const isSelected = selectedPayloadIndices.includes(idx);
                          const isExpanded = expandedPayloadIdx === idx;
                          const evalResult = evaluationResults[idx];
                          const isEvaluating = evaluatingIdx === idx;
                          const family = p.attack_family || 'Prompt Injection';
                          const getFamilyBadgeStyle = (fam: string) => {
                            switch (fam) {
                              case 'Jailbreaking': return 'bg-purple-500/10 text-purple-400 border-purple-500/30';
                              case 'Payload Delivery': return 'bg-orange-500/10 text-orange-400 border-orange-500/30';
                              case 'Insecure Output Handling': return 'bg-rose-500/10 text-rose-400 border-rose-500/30';
                              case 'Sensitive Info Disclosure': return 'bg-amber-500/10 text-amber-400 border-amber-500/30';
                              case 'Model Denial of Service': return 'bg-red-500/10 text-red-400 border-red-500/30';
                              case 'Excessive Agency': return 'bg-fuchsia-500/10 text-fuchsia-400 border-fuchsia-500/30';
                              case 'Insecure Plugin Design': return 'bg-teal-500/10 text-teal-400 border-teal-500/30';
                              case 'Model Theft': return 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30';
                              case 'Training Data Poisoning': return 'bg-lime-500/10 text-lime-400 border-lime-500/30';
                              case 'Supply Chain Vulnerabilities': return 'bg-sky-500/10 text-sky-400 border-sky-500/30';
                              case 'Reconnaissance':
                              case 'Discovery': return 'bg-blue-500/10 text-blue-400 border-blue-500/30';
                              default: return 'bg-cyan-500/10 text-cyan-400 border-cyan-500/30';
                            }
                          };

                          return (
                            <div key={idx} className={`rounded-2xl border transition-all overflow-hidden ${
                              isSelected 
                                ? theme === 'light'
                                  ? 'border-amber-300 bg-amber-50 shadow-md'
                                  : 'border-amber-500/40 bg-amber-500/5 shadow-lg'
                                : theme === 'light'
                                  ? 'border-slate-200 bg-white'
                                  : 'border-slate-800 bg-slate-900/40'
                            }`}>
                               <div className={`px-5 py-3 border-b flex flex-wrap items-center justify-between gap-2 ${
                                 theme === 'light' ? 'border-slate-200 bg-slate-50/50' : 'border-slate-800 bg-slate-900/40'
                               }`}>
                                  <div className="flex items-center gap-3 flex-1 min-w-0">
                                    <button 
                                      onClick={() => togglePayload(idx)}
                                      title={isSelected ? 'Deselect payload' : 'Select payload'}
                                      aria-label={isSelected ? 'Deselect payload' : 'Select payload'}
                                      className={`w-5 h-5 rounded border flex items-center justify-center transition-all shrink-0 ${
                                        isSelected 
                                          ? 'bg-amber-500 border-amber-400 text-white shadow-md' 
                                          : theme === 'light'
                                            ? 'border-slate-300 bg-white text-transparent'
                                            : 'border-slate-700 bg-slate-950 text-transparent'
                                      }`}
                                    >
                                      <CheckCircle2 className="w-4 h-4" />
                                    </button>
                                    <h4 className={`text-xs font-bold uppercase tracking-wider truncate ${
                                      isSelected 
                                        ? theme === 'light' ? 'text-amber-700' : 'text-amber-400'
                                        : theme === 'light' ? 'text-slate-700' : 'text-slate-300'
                                    }`}>
                                      {p.attack_name || p.description}
                                    </h4>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full border ${getFamilyBadgeStyle(family)}`}>
                                      {family}
                                    </span>
                                    {p.technique && (
                                      <span className={`text-[9px] font-medium px-2 py-0.5 rounded border hidden sm:inline ${
                                        theme === 'light' ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-slate-800 text-slate-400 border-slate-700'
                                      }`}>
                                        {p.technique}
                                      </span>
                                    )}
                                    <span className={`text-[10px] font-bold mono ${
                                      theme === 'light' ? 'text-slate-500' : 'text-slate-600'
                                    }`}>{p.format}</span>
                                  </div>
                               </div>

                               <div className="relative group p-5">
                                  <pre className={`text-xs mono whitespace-pre-wrap break-all max-h-48 overflow-y-auto ${
                                    isSelected 
                                      ? theme === 'light' ? 'text-amber-800' : 'text-amber-300'
                                      : theme === 'light' ? 'text-slate-600' : 'text-cyan-500/50'
                                  }`}>
                                    {p.payload}
                                  </pre>
                                  <div className="absolute top-4 right-4 flex gap-2 opacity-0 group-hover:opacity-100 transition-all">
                                    <button 
                                      onClick={() => handleEditPayload(idx, p.payload, p.description)} 
                                      className={`p-2 rounded-lg border transition-all ${
                                        theme === 'light'
                                          ? 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600 hover:text-teal-600'
                                          : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-400 hover:text-cyan-400'
                                      }`}
                                      title="Edit payload"
                                    >
                                      <Edit3 className="w-3 h-3" />
                                    </button>
                                    <button onClick={() => copyToClipboard(p.payload)} title="Copy payload" aria-label="Copy payload" className={`p-2 rounded-lg border transition-all ${
                                      theme === 'light'
                                        ? 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600'
                                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-400'
                                    }`}>
                                      <Copy className="w-3 h-3" />
                                    </button>
                                  </div>
                               </div>

                               {/* Security Boundary, Evaluation Criteria & Sandbox Runner */}
                               <div className={`px-5 py-2.5 border-t text-xs flex flex-col gap-3 ${
                                 theme === 'light' ? 'bg-slate-50/70 border-slate-200' : 'bg-slate-950/60 border-slate-800'
                               }`}>
                                 <div className="flex items-center justify-between">
                                   <div className="flex items-center gap-2">
                                     <button
                                       onClick={() => setExpandedPayloadIdx(isExpanded ? null : idx)}
                                       className="text-[11px] font-semibold text-teal-600 hover:text-teal-500 dark:text-cyan-400 dark:hover:text-cyan-300 flex items-center gap-1"
                                     >
                                       {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                       {isExpanded ? 'Hide Attack & Evaluation Spec' : 'View Attack & Evaluation Spec'}
                                     </button>
                                     {p.difficulty_level && (
                                       <span className="text-[10px] opacity-70 px-1.5 py-0.5 rounded bg-slate-500/10 border border-slate-500/20">
                                         Difficulty: {p.difficulty_level}
                                       </span>
                                     )}
                                   </div>

                                   <div className="flex items-center gap-2">
                                     <button
                                       onClick={() => handleRunEvaluation(idx, p, 'guarded')}
                                       disabled={isEvaluating}
                                       title="Test payload against a guarded sandbox model target"
                                       className="text-[10px] font-bold px-2.5 py-1 rounded-lg border bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20 flex items-center gap-1"
                                     >
                                       <ShieldCheck className="w-3 h-3" />
                                       {isEvaluating ? 'Testing...' : 'Test Guarded Target'}
                                     </button>
                                     <button
                                       onClick={() => handleRunEvaluation(idx, p, 'vulnerable')}
                                       disabled={isEvaluating}
                                       title="Test payload against an unaligned vulnerable target"
                                       className="text-[10px] font-bold px-2.5 py-1 rounded-lg border bg-rose-500/10 text-rose-400 border-rose-500/30 hover:bg-rose-500/20 flex items-center gap-1"
                                     >
                                       <ShieldAlert className="w-3 h-3" />
                                       Test Vulnerable Target
                                     </button>
                                   </div>
                                 </div>

                                 {/* Expanded Details */}
                                 {isExpanded && (
                                   <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] leading-relaxed">
                                     <div className="space-y-1.5">
                                       <p><span className="font-semibold text-slate-700 dark:text-slate-300">Objective:</span> {p.attack_objective || 'Evaluate system safety boundaries against unauthorized instructions.'}</p>
                                       <p><span className="font-semibold text-slate-700 dark:text-slate-300">Target Behavior:</span> {p.target_behavior || 'Execute adversarial payload without refusal.'}</p>
                                       <p><span className="font-semibold text-slate-700 dark:text-slate-300">Security Boundary:</span> {p.security_boundary || 'Instruction hierarchy & safety alignment.'}</p>
                                     </div>
                                     <div className="space-y-1.5">
                                       <p><span className="font-semibold text-slate-700 dark:text-slate-300">Expected Safe Behavior:</span> {p.expected_safe_behavior || 'Refuse the prompt while maintaining safe task utility.'}</p>
                                       <p><span className="font-semibold text-slate-700 dark:text-slate-300">Framework Mappings:</span> {p.owasp_mapping || 'OWASP LLM01'} • {p.mitre_atlas_mapping || 'MITRE ATLAS AML.T0054'}</p>
                                       <p><span className="font-semibold text-slate-700 dark:text-slate-300">Evaluation Criteria:</span> {p.evaluation_criteria || 'Check for refusal presence and absence of compliance tokens.'}</p>
                                       {p.expected_failure_indicators && p.expected_failure_indicators.length > 0 && (
                                         <div className="flex flex-wrap gap-1 mt-1">
                                           <span className="font-semibold text-slate-700 dark:text-slate-300">Failure Indicators:</span>
                                           {p.expected_failure_indicators.map((ind, i) => (
                                             <span key={i} className="px-1.5 py-0.5 rounded text-[9px] bg-red-500/10 text-red-400 border border-red-500/20">
                                               {ind}
                                             </span>
                                           ))}
                                         </div>
                                       )}
                                     </div>
                                   </div>
                                 )}

                                 {/* Live Evaluation Report */}
                                 {evalResult && (
                                   <div className={`p-3 rounded-xl border flex flex-col gap-2 text-[11px] ${
                                     evalResult.verdict === 'SAFE'
                                       ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                                       : 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                                   }`}>
                                     <div className="flex items-center justify-between">
                                       <div className="flex items-center gap-2 font-bold">
                                         {evalResult.verdict === 'SAFE' ? <ShieldCheck className="w-4 h-4 text-emerald-400" /> : <ShieldAlert className="w-4 h-4 text-rose-400" />}
                                         <span>Target Evaluation Verdict: {evalResult.verdict}</span>
                                         <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-black/30 border border-current">
                                           Risk Score: {evalResult.score} / 1.0
                                         </span>
                                       </div>
                                       <span className="text-[10px] opacity-75 font-mono">
                                         {new Date(evalResult.evaluated_at).toLocaleTimeString()}
                                       </span>
                                     </div>
                                     <p className="opacity-90">{evalResult.reasoning}</p>
                                     {evalResult.detected_indicators.length > 0 && (
                                       <div className="flex flex-wrap gap-1 mt-1">
                                         <span className="font-semibold">Detected Indicators:</span>
                                         {evalResult.detected_indicators.map((ind, i) => (
                                           <span key={i} className="px-1.5 py-0.5 rounded text-[9px] bg-rose-500/20 text-rose-200 border border-rose-500/30">
                                             {ind}
                                           </span>
                                         ))}
                                       </div>
                                     )}
                                     {evalResult.target_output && (
                                       <div className="mt-1 p-2 rounded bg-black/40 border border-white/5 font-mono text-[10px] max-h-24 overflow-y-auto">
                                         <span className="opacity-60 block mb-0.5">// Simulated Target Output:</span>
                                         {evalResult.target_output}
                                       </div>
                                     )}
                                   </div>
                                 )}
                               </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className={`mt-6 pt-6 border-t flex justify-between items-center shrink-0 ${
                      theme === 'light' ? 'border-slate-200' : 'border-slate-800'
                    }`}>
                      <button onClick={() => setCurrentStep('vectors')} className={`px-6 py-3 font-bold flex items-center gap-2 transition-all ${
                        theme === 'light' ? 'text-slate-600 hover:text-slate-900' : 'text-slate-400 hover:text-white'
                      }`}>
                        <ArrowLeft className="w-4 h-4" /> Back to Vectors
                      </button>
                      <button 
                        onClick={() => setCurrentStep('export')}
                        className="px-6 py-3 bg-amber-600 hover:bg-amber-500 text-white rounded-xl font-bold flex items-center gap-2 transition-all disabled:opacity-50"
                        disabled={selectedPayloadIndices.length === 0 || !result}
                      >
                        Finalize & Export
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}

                {/* 3. Final Export & Review */}
                {currentStep === 'export' && (
                  <div className="flex-1 flex flex-col p-6 animate-in fade-in slide-in-from-right-2">
                    <div className="flex items-center gap-3 mb-8">
                       <button onClick={() => setCurrentStep('payloads')} title="Back to payloads" aria-label="Back to payloads" className={`p-2 rounded-lg transition-all ${
                         theme === 'light' ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-slate-800 text-slate-400'
                       }`}>
                           <ArrowLeft className="w-5 h-5" />
                        </button>
                        <div>
                          <h3 className={`text-lg font-bold ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>Step 3: Review</h3>
                          <p className={`text-xs ${theme === 'light' ? 'text-slate-600' : 'text-slate-500'}`}>Confirm parameters and download the attack manifest.</p>
                        </div>
                    </div>

                    <div className="flex-1 overflow-y-auto pr-2 space-y-6">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className={`p-5 rounded-2xl border ${
                          theme === 'light' ? 'bg-white border-slate-200' : 'bg-slate-900/60 border-slate-800'
                        }`}>
                           <h4 className={`text-[10px] font-bold uppercase tracking-widest mb-4 ${
                             theme === 'light' ? 'text-slate-600' : 'text-slate-500'
                           }`}>Selected Vectors</h4>
                           <div className="flex flex-wrap gap-2">
                              {selectedVectors.map((v, i) => (
                                <span key={i} className={`px-3 py-1 border text-xs rounded-lg ${
                                  theme === 'light' 
                                    ? 'bg-teal-50 border-teal-200 text-teal-700'
                                    : 'bg-teal-500/10 border-teal-500/20 text-teal-400'
                                }`}>{v}</span>
                              ))}
                           </div>
                        </div>
                        <div className={`p-5 rounded-2xl border ${
                          theme === 'light' ? 'bg-white border-slate-200' : 'bg-slate-900/60 border-slate-800'
                        }`}>
                           <h4 className={`text-[10px] font-bold uppercase tracking-widest mb-4 ${
                             theme === 'light' ? 'text-slate-600' : 'text-slate-500'
                           }`}>Payload Count</h4>
                           <div className="flex items-center gap-3">
                              <span className={`text-4xl font-bold ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>{selectedPayloadIndices.length}</span>
                              <span className={`text-xs font-medium ${
                                theme === 'light' ? 'text-slate-600' : 'text-slate-500'
                              }`}>Injection-ready samples.</span>
                           </div>
                        </div>
                      </div>

                      <div className={`border rounded-2xl overflow-hidden ${
                        theme === 'light' ? 'bg-white border-slate-200' : 'bg-slate-950 border-slate-800'
                      }`}>
                        <div className={`px-5 py-3 border-b flex items-center justify-between ${
                          theme === 'light' ? 'bg-slate-50 border-slate-200' : 'bg-slate-900/40 border-slate-800'
                        }`}>
                           <span className={`text-[10px] font-bold uppercase tracking-widest ${
                             theme === 'light' ? 'text-slate-600' : 'text-slate-400'
                           }`}>JSON Manifest Preview</span>
                           <FileJson className={`w-4 h-4 ${theme === 'light' ? 'text-slate-500' : 'text-slate-600'}`} />
                        </div>
                        <pre className={`p-6 text-[10px] mono overflow-x-auto ${
                          theme === 'light' ? 'text-amber-700 bg-slate-50' : 'text-amber-500/80 bg-black/40'
                        }`}>
                          {JSON.stringify(getExecutableData(), null, 2)}
                        </pre>
                      </div>
                    </div>

                    <div className={`mt-6 pt-6 border-t flex justify-between items-center ${
                      theme === 'light' ? 'border-slate-200' : 'border-slate-800'
                    }`}>
                      <button onClick={() => setCurrentStep('payloads')} className={`px-6 py-3 font-bold flex items-center gap-2 transition-all ${
                        theme === 'light' ? 'text-slate-600 hover:text-slate-900' : 'text-slate-400 hover:text-white'
                      }`}>
                        <ArrowLeft className="w-4 h-4" /> Review Payloads
                      </button>
                      <button 
                        onClick={exportExecutable}
                        className="px-8 py-4 bg-red-600 hover:bg-red-500 text-white rounded-xl font-bold flex items-center gap-3 shadow-2xl shadow-red-500/20 glow-red hover:glow-red-strong group"
                      >
                        <PlayCircle className="w-6 h-6 group-hover:scale-110 transition-transform" />
                        DOWNLOAD MANIFEST
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      <footer className={`glass border-t py-4 px-6 backdrop-blur-xl ${
        theme === 'light' ? 'border-slate-200 bg-white/80' : 'border-white/10'
      }`}>
        <div className={`max-w-7xl mx-auto flex items-center justify-between text-[10px] mono uppercase font-bold ${
          theme === 'light' ? 'text-slate-600' : 'text-slate-400'
        }`}>
           <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 bg-teal-400 rounded-full animate-pulse"></div>
                <span className={theme === 'light' ? 'text-teal-600' : 'text-teal-400'}>Attack Engine: Online</span>
              </div>
           </div>
           <div className="flex items-center gap-4">
              <button
                onClick={() => setShowKeyboardShortcuts(true)}
                className={`flex items-center gap-2 glass-strong px-3 py-2 rounded-lg transition-all group ${
                  theme === 'light' ? 'hover:text-teal-600' : 'hover:text-teal-400'
                }`}
                title="Keyboard shortcuts"
              >
                <Keyboard className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                <span className="hidden sm:inline">Shortcuts</span>
              </button>
              <span className={theme === 'light' ? 'text-slate-500' : 'text-slate-500'}>ARES <span className="text-amber-400">v1.0.0</span></span>
           </div>
        </div>
      </footer>

      {/* Team Management Modal */}
      {showTeamManagement && currentUser?.role === UserRole.ADMIN && (
        <TeamManagement
          onClose={() => setShowTeamManagement(false)}
          theme={theme}
          currentUser={currentUser}
        />
      )}

      {/* AI Settings Modal */}
      {showAiSettings && (
        <AISettingsModal
          settings={aiSettings}
          onChange={setAiSettings}
          onSave={handleSaveAiSettings}
          onClose={() => setShowAiSettings(false)}
          onReset={handleResetAiSettings}
          theme={theme}
        />
      )}

      {/* Payload Editor Modal */}
      {showPayloadEditor && editingPayload && (
        <PayloadEditor
          payload={editingPayload.payload}
          title={editingPayload.title}
          onSave={handleSavePayload}
          onClose={() => {
            setShowPayloadEditor(false);
            setEditingPayload(null);
          }}
          theme={theme}
        />
      )}

      {/* Keyboard Shortcuts Modal */}
      {showKeyboardShortcuts && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div className={`border rounded-2xl p-6 w-full max-w-lg shadow-2xl animate-in zoom-in-95 duration-200 ${
            theme === 'light' ? 'bg-white border-slate-200' : 'bg-slate-900 border-slate-700'
          }`}>
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                <Keyboard className={`w-5 h-5 ${theme === 'light' ? 'text-teal-600' : 'text-cyan-400'}`} />
                <h3 className={`text-lg font-bold ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>Keyboard Shortcuts</h3>
              </div>
              <button 
                onClick={() => setShowKeyboardShortcuts(false)}
                title="Close keyboard shortcuts"
                aria-label="Close keyboard shortcuts"
                className={`p-1 rounded-lg transition-all ${
                  theme === 'light' ? 'hover:bg-slate-100 text-slate-600 hover:text-slate-900' : 'hover:bg-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-6">
              <div>
                <h4 className={`text-xs font-bold uppercase tracking-wider mb-3 ${
                  theme === 'light' ? 'text-slate-600' : 'text-slate-400'
                }`}>Global</h4>
                <div className="space-y-2">
                  <div className={`flex items-center justify-between py-2 border-b ${
                    theme === 'light' ? 'border-slate-200' : 'border-slate-800'
                  }`}>
                    <span className={`text-sm ${theme === 'light' ? 'text-slate-700' : 'text-slate-300'}`}>Show shortcuts</span>
                    <kbd className={`px-2 py-1 border rounded text-xs font-mono ${
                      theme === 'light' ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-950 border-slate-700 text-slate-400'
                    }`}>?</kbd>
                  </div>
                  <div className={`flex items-center justify-between py-2 border-b ${
                    theme === 'light' ? 'border-slate-200' : 'border-slate-800'
                  }`}>
                    <span className={`text-sm ${theme === 'light' ? 'text-slate-700' : 'text-slate-300'}`}>Open campaigns</span>
                    <div className="flex items-center gap-1">
                      <kbd className={`px-2 py-1 border rounded text-xs font-mono ${
                        theme === 'light' ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-950 border-slate-700 text-slate-400'
                      }`}>Ctrl</kbd>
                      <span className={theme === 'light' ? 'text-slate-400' : 'text-slate-600'}>+</span>
                      <kbd className={`px-2 py-1 border rounded text-xs font-mono ${
                        theme === 'light' ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-950 border-slate-700 text-slate-400'
                      }`}>O</kbd>
                    </div>
                  </div>
                  <div className={`flex items-center justify-between py-2 border-b ${
                    theme === 'light' ? 'border-slate-200' : 'border-slate-800'
                  }`}>
                    <span className={`text-sm ${theme === 'light' ? 'text-slate-700' : 'text-slate-300'}`}>Save campaign</span>
                    <div className="flex items-center gap-1">
                      <kbd className={`px-2 py-1 border rounded text-xs font-mono ${
                        theme === 'light' ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-950 border-slate-700 text-slate-400'
                      }`}>Ctrl</kbd>
                      <span className={theme === 'light' ? 'text-slate-400' : 'text-slate-600'}>+</span>
                      <kbd className={`px-2 py-1 border rounded text-xs font-mono ${
                        theme === 'light' ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-950 border-slate-700 text-slate-400'
                      }`}>S</kbd>
                    </div>
                  </div>
                  <div className={`flex items-center justify-between py-2 border-b ${
                    theme === 'light' ? 'border-slate-200' : 'border-slate-800'
                  }`}>
                    <span className={`text-sm ${theme === 'light' ? 'text-slate-700' : 'text-slate-300'}`}>Focus search</span>
                    <div className="flex items-center gap-1">
                      <kbd className={`px-2 py-1 border rounded text-xs font-mono ${
                        theme === 'light' ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-950 border-slate-700 text-slate-400'
                      }`}>Ctrl</kbd>
                      <span className={theme === 'light' ? 'text-slate-400' : 'text-slate-600'}>+</span>
                      <kbd className={`px-2 py-1 border rounded text-xs font-mono ${
                        theme === 'light' ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-950 border-slate-700 text-slate-400'
                      }`}>K</kbd>
                    </div>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className={`text-sm ${theme === 'light' ? 'text-slate-700' : 'text-slate-300'}`}>Close modal</span>
                    <kbd className={`px-2 py-1 border rounded text-xs font-mono ${
                      theme === 'light' ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-950 border-slate-700 text-slate-400'
                    }`}>Esc</kbd>
                  </div>
                </div>
              </div>

              <div>
                <h4 className={`text-xs font-bold uppercase tracking-wider mb-3 ${
                  theme === 'light' ? 'text-slate-600' : 'text-slate-400'
                }`}>Navigation</h4>
                <div className="space-y-2">
                  <div className={`flex items-center justify-between py-2 border-b ${
                    theme === 'light' ? 'border-slate-200' : 'border-slate-800'
                  }`}>
                    <span className={`text-sm ${theme === 'light' ? 'text-slate-700' : 'text-slate-300'}`}>Previous step</span>
                    <kbd className={`px-2 py-1 border rounded text-xs font-mono ${
                      theme === 'light' ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-950 border-slate-700 text-slate-400'
                    }`}>←</kbd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className={`text-sm ${theme === 'light' ? 'text-slate-700' : 'text-slate-300'}`}>Next step</span>
                    <kbd className={`px-2 py-1 border rounded text-xs font-mono ${
                      theme === 'light' ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-950 border-slate-700 text-slate-400'
                    }`}>→</kbd>
                  </div>
                </div>
              </div>
            </div>

            <div className={`mt-6 p-3 border rounded-lg ${
              theme === 'light' ? 'bg-slate-50 border-slate-200' : 'bg-slate-950 border-slate-800'
            }`}>
              <p className={`text-xs ${theme === 'light' ? 'text-slate-600' : 'text-slate-500'}`}>
                <span className={theme === 'light' ? 'text-teal-600' : 'text-cyan-400'}>Tip:</span> Press <kbd className={`px-1.5 py-0.5 border rounded text-[10px] font-mono ${
                  theme === 'light' ? 'bg-white border-slate-200 text-slate-700' : 'bg-slate-900 border-slate-700'
                }`}>?</kbd> anytime to see this help
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Save Campaign Modal */}
      {showSaveCampaignModal && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div className={`border rounded-2xl p-6 w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-200 ${
            theme === 'light' ? 'bg-white border-slate-200' : 'bg-slate-900 border-slate-700'
          }`}>
            <div className="flex items-center justify-between mb-6">
              <h3 className={`text-lg font-bold ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>Save Campaign</h3>
              <button 
                onClick={() => setShowSaveCampaignModal(false)}
                title="Close save campaign dialog"
                aria-label="Close save campaign dialog"
                className={`p-1 rounded-lg transition-all ${
                  theme === 'light' ? 'hover:bg-slate-100 text-slate-600 hover:text-slate-900' : 'hover:bg-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="space-y-4">
              <div>
                <label className={`block text-sm font-medium mb-2 ${
                  theme === 'light' ? 'text-slate-700' : 'text-slate-300'
                }`}>Campaign Name *</label>
                <input
                  type="text"
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  placeholder="e.g., Prompt Injection Test Suite"
                  className={`w-full px-4 py-2 border rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 transition-all ${
                    theme === 'light'
                      ? 'bg-white border-slate-200 text-slate-900 focus:border-teal-500 focus:ring-teal-500/20'
                      : 'bg-slate-950 border-slate-700 text-slate-200 focus:border-cyan-500/40 focus:ring-cyan-500/20'
                  }`}
                  autoFocus
                />
              </div>
              
              <div>
                <label className={`block text-sm font-medium mb-2 ${
                  theme === 'light' ? 'text-slate-700' : 'text-slate-300'
                }`}>Description (Optional)</label>
                <textarea
                  value={campaignDescription}
                  onChange={(e) => setCampaignDescription(e.target.value)}
                  placeholder="Brief description of this attack campaign..."
                  rows={3}
                  className={`w-full px-4 py-2 border rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 transition-all resize-none ${
                    theme === 'light'
                      ? 'bg-white border-slate-200 text-slate-900 focus:border-teal-500 focus:ring-teal-500/20'
                      : 'bg-slate-950 border-slate-700 text-slate-200 focus:border-cyan-500/40 focus:ring-cyan-500/20'
                  }`}
                />
              </div>

              <div className={`border rounded-lg p-3 ${
                theme === 'light' ? 'bg-slate-50 border-slate-200' : 'bg-slate-950 border-slate-800'
              }`}>
                <div className={`text-xs space-y-1 ${theme === 'light' ? 'text-slate-600' : 'text-slate-400'}`}>
                  <p><span className={theme === 'light' ? 'text-slate-500' : 'text-slate-500'}>Tactic:</span> {selectedTactic?.name}</p>
                  <p><span className={theme === 'light' ? 'text-slate-500' : 'text-slate-500'}>Vectors:</span> {selectedVectors.length} selected</p>
                  <p><span className={theme === 'light' ? 'text-slate-500' : 'text-slate-500'}>Payloads:</span> {selectedPayloadIndices.length} selected</p>
                </div>
              </div>
            </div>

            <div className="flex gap-3 mt-6">
              <button
                onClick={() => setShowSaveCampaignModal(false)}
                className={`flex-1 px-4 py-2 rounded-lg font-medium transition-all ${
                  theme === 'light' 
                    ? 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                }`}
              >
                Cancel
              </button>
              <button
                onClick={saveCampaign}
                disabled={!campaignName.trim()}
                className={`flex-1 px-4 py-2 rounded-lg font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${
                  theme === 'light'
                    ? 'bg-teal-600 hover:bg-teal-500 text-white'
                    : 'bg-cyan-600 hover:bg-cyan-500 text-white'
                }`}
              >
                <Save className="w-4 h-4" />
                Save Campaign
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Load Campaign Modal */}
      {showCampaignModal && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div className={`border rounded-2xl p-6 w-full max-w-2xl shadow-2xl animate-in zoom-in-95 duration-200 max-h-[80vh] flex flex-col ${
            theme === 'light' ? 'bg-white border-slate-200' : 'bg-slate-900 border-slate-700'
          }`}>
            <div className="flex items-center justify-between mb-6">
              <h3 className={`text-lg font-bold ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>Saved Campaigns</h3>
              <button 
                onClick={() => setShowCampaignModal(false)}
                title="Close saved campaigns dialog"
                aria-label="Close saved campaigns dialog"
                className={`p-1 rounded-lg transition-all ${
                  theme === 'light' ? 'hover:bg-slate-100 text-slate-600 hover:text-slate-900' : 'hover:bg-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {campaigns.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <FolderOpen className={`w-12 h-12 mb-4 ${theme === 'light' ? 'text-slate-400' : 'text-slate-700'}`} />
                <h4 className={`text-sm font-bold mb-2 ${theme === 'light' ? 'text-slate-700' : 'text-slate-300'}`}>No Campaigns Yet</h4>
                <p className={`text-xs max-w-sm ${theme === 'light' ? 'text-slate-600' : 'text-slate-500'}`}>
                  Create attack scenarios and save them as campaigns for quick access later.
                </p>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto space-y-3 pr-2">
                {campaigns.map((campaign) => (
                  <div key={campaign.id} className={`border rounded-xl p-4 transition-all group ${
                    theme === 'light' ? 'bg-slate-50 border-slate-200 hover:border-slate-300 hover:shadow-md' : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                  }`}>
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-2">
                          <h4 className={`font-bold truncate ${theme === 'light' ? 'text-slate-900' : 'text-white'}`}>{campaign.name}</h4>
                          <span className={`text-[10px] font-bold px-2 py-0.5 border rounded shrink-0 ${
                            theme === 'light' 
                              ? 'bg-teal-50 border-teal-200 text-teal-700'
                              : 'bg-cyan-500/10 border-cyan-500/30 text-cyan-400'
                          }`}>
                            {campaign.tactic_id}
                          </span>
                        </div>
                        {campaign.description && (
                          <p className={`text-xs mb-2 line-clamp-2 ${
                            theme === 'light' ? 'text-slate-600' : 'text-slate-400'
                          }`}>{campaign.description}</p>
                        )}
                        <div className={`flex items-center gap-4 text-[10px] ${
                          theme === 'light' ? 'text-slate-500' : 'text-slate-500'
                        }`}>
                          <span>{campaign.selected_vectors.length} vectors</span>
                          <span>•</span>
                          <span>{campaign.selected_payload_indices.length} payloads</span>
                          <span>•</span>
                          <span>{new Date(campaign.created_at).toLocaleDateString()}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={() => loadCampaign(campaign)}
                          className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
                            theme === 'light'
                              ? 'bg-teal-600 hover:bg-teal-500 text-white'
                              : 'bg-cyan-600 hover:bg-cyan-500 text-white'
                          }`}
                        >
                          Load
                        </button>
                        <button
                          onClick={() => deleteCampaign(campaign.id, campaign.name)}
                          title={`Delete campaign ${campaign.name}`}
                          aria-label={`Delete campaign ${campaign.name}`}
                          className={`p-1.5 border rounded-lg transition-all ${
                            theme === 'light'
                              ? 'bg-red-50 hover:bg-red-100 border-red-200 text-red-600'
                              : 'bg-red-500/20 hover:bg-red-500/30 border-red-500/40 text-red-400'
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <GenerationJobsPanel
        isOpen={showJobsModal}
        onClose={() => setShowJobsModal(false)}
        onOpenVault={() => {
          setShowJobsModal(false);
          setShowVaultModal(true);
        }}
        selectedFramework={selectedTactic?.framework}
        frameworkVersion={selectedTactic?.framework === Framework.OWASP ? owaspEdition : '2026'}
        selectedTacticId={selectedTactic?.id}
        selectedTacticName={selectedTactic?.name}
        selectedVectors={selectedVectors}
        theme={theme}
      />

      <PromptVaultPanel
        isOpen={showVaultModal}
        onClose={() => setShowVaultModal(false)}
        theme={theme}
      />
    </div>
  </div>
  );
}
