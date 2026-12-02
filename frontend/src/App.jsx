import React, { useState, useEffect } from 'react';
import {
  Download,
  Link as LinkIcon,
  Clipboard,
  X,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Film,
  ShieldCheck,
  Zap,
  MessageSquare,
  RefreshCw,
  ExternalLink,
  Search,
  Clock,
  Send,
  Users,
  Percent,
  Check,
  MessageCircle,
  SlidersHorizontal,
  ChevronRight
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from './components/ui/card';
import { Badge } from './components/ui/badge';
import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { Tabs, TabsList, TabsTrigger, TabsContent } from './components/ui/tabs';

const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/+$/, '');

export default function App() {
  const [activeTab, setActiveTab] = useState('dms'); // 'dms', 'comments', or 'downloader'
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reelData, setReelData] = useState(null);

  // Live Comments state
  const [comments, setComments] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState('ALL'); // 'ALL', 'COLLAB', 'LINK', 'PRICE', 'INFO', 'GENERAL'
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [backendConnected, setBackendConnected] = useState(true);

  // Live DMs & Shared Reels state
  const [dms, setDms] = useState([]);
  const [dmSearchQuery, setDmSearchQuery] = useState('');
  const [isRefreshingDms, setIsRefreshingDms] = useState(false);
  const [copiedScriptId, setCopiedScriptId] = useState(null);
  const [scriptSearchQuery, setScriptSearchQuery] = useState('');
  const [selectedScriptReel, setSelectedScriptReel] = useState(null);
  const [scriptPage, setScriptPage] = useState(1);
  const [selectedScriptCategory, setSelectedScriptCategory] = useState('All');

  // Per-staff Instagram Login & Session state
  const [igUser, setIgUser] = useState(() => localStorage.getItem('reelflow_ig_user') || '');
  const [showLoginModal, setShowLoginModal] = useState(() => !localStorage.getItem('reelflow_ig_user'));
  const [loginUsername, setLoginUsername] = useState('');
  const [loginMode, setLoginMode] = useState('connect'); // 'connect' (Employee) | 'admin' (1-Time Chrome)
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [loginInfo, setLoginInfo] = useState('');

  const handleIgLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    setLoginInfo(loginMode === 'admin' ? 'Chrome window opened on the server/PC. Please log into Instagram there...' : '');
    setLoginLoading(true);
    try {
      const endpoint = loginMode === 'admin' ? '/api/auth/browser-login' : '/api/auth/connect';
      const res = await fetch(`${API_BASE_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: loginUsername }),
      });
      const data = await res.json();
      if (data.success && data.username) {
        localStorage.setItem('reelflow_ig_user', data.username);
        setIgUser(data.username);
        setShowLoginModal(false);
        setLoginInfo('');
        fetchDms(data.username);
        fetchComments(data.username);
      } else {
        setLoginInfo('');
        if (data.needsAdminSetup) setLoginMode('admin');
        setLoginError(data.error || 'Could not connect Instagram account.');
      }
    } catch (err) {
      setLoginInfo('');
      setLoginError(err.message || 'Could not reach backend server.');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleIgLogout = async () => {
    const cur = igUser;
    localStorage.removeItem('reelflow_ig_user');
    setIgUser('');
    setDms([]);
    setComments([]);
    setLoginError('');
    setLoginInfo('');
    setShowLoginModal(true);
    if (cur) {
      fetch(`${API_BASE_URL}/api/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cur }),
      }).catch(() => { });
    }
  };

  const handleCopyScript = (id, text) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedScriptId(id);
    setTimeout(() => setCopiedScriptId(null), 2500);
  };

  const getReelTitle = (item) => {
    const raw = item?.reel?.aiAnalysis || '';
    const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      const cleaned = line
        .replace(/^#+\s*/, '')
        .replace(/^\d+\.\s*/, '')
        .replace(/\*\*/g, '')
        .replace(/^[-*]\s*/, '')
        .trim();
      if (cleaned && cleaned !== '---' && cleaned.length > 3) {
        return cleaned.length > 68 ? `${cleaned.slice(0, 68)}...` : cleaned;
      }
    }
    return item?.text || `Shared Reel (${item?.reel?.shortcode || 'Video'})`;
  };

  const renderInlineBold = (line) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, idx) =>
      part.startsWith('**') && part.endsWith('**') ? (
        <strong key={idx} className="font-semibold text-zinc-100">
          {part.slice(2, -2)}
        </strong>
      ) : (
        <span key={idx}>{part}</span>
      )
    );
  };

  const renderFormattedAnalysis = (text) => {
    if (!text) return null;
    return text.split('\n').map((rawLine, idx) => {
      const line = rawLine.trim();
      if (!line) return <div key={idx} className="h-1.5" />;

      if (line.startsWith('### ')) {
        return (
          <h4 key={idx} className="text-xs font-semibold text-purple-300 pt-2">
            {renderInlineBold(line.slice(4))}
          </h4>
        );
      }
      if (line.startsWith('## ')) {
        return (
          <h3 key={idx} className="text-[13px] font-semibold text-zinc-100 pt-2.5 pb-0.5 border-b border-zinc-800/70">
            {renderInlineBold(line.slice(3))}
          </h3>
        );
      }
      if (line.startsWith('# ')) {
        return (
          <h2 key={idx} className="text-[13px] font-bold tracking-wide text-purple-200 pt-3 first:pt-0 pb-1.5 border-b border-purple-800/40">
            {renderInlineBold(line.slice(2))}
          </h2>
        );
      }
      if (line.startsWith('- ') || line.startsWith('* ')) {
        return (
          <div key={idx} className="flex items-start gap-2.5 pl-1 text-xs text-zinc-300 leading-relaxed">
            <span className="w-1.5 h-1.5 rounded-full bg-purple-400/80 mt-1.5 shrink-0" />
            <div className="flex-1 min-w-0">{renderInlineBold(line.slice(2))}</div>
          </div>
        );
      }
      return (
        <p key={idx} className="text-xs text-zinc-300 leading-relaxed">
          {renderInlineBold(line)}
        </p>
      );
    });
  };

  // Fetch direct messages from backend /api/dms
  const fetchDms = async (userOverride) => {
    const activeUser = userOverride !== undefined ? userOverride : igUser;
    const qs = activeUser ? `?username=${encodeURIComponent(activeUser)}` : '';
    try {
      setIsRefreshingDms(true);
      const res = await fetch(`${API_BASE_URL}/api/dms${qs}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.dms)) {
          setDms(data.dms);
          setBackendConnected(true);
        }
      }
    } catch (e) {
    } finally {
      setTimeout(() => setIsRefreshingDms(false), 500);
    }
  };

  // Fetch comments from backend /api/comments
  const fetchComments = async (userOverride) => {
    const activeUser = userOverride !== undefined ? userOverride : igUser;
    const qs = activeUser ? `?username=${encodeURIComponent(activeUser)}` : '';
    try {
      setIsRefreshing(true);
      const res = await fetch(`${API_BASE_URL}/api/comments${qs}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.comments)) {
          // Newest comments first
          setComments([...data.comments].reverse());
          setBackendConnected(true);
        }
      } else {
        setBackendConnected(false);
      }
    } catch (err) {
      setBackendConnected(false);
    } finally {
      setTimeout(() => setIsRefreshing(false), 500);
    }
  };

  // Poll comments and DMs every 3 seconds
  useEffect(() => {
    fetchComments(igUser);
    fetchDms(igUser);
    const interval = setInterval(() => {
      fetchComments(igUser);
      fetchDms(igUser);
    }, 3000);
    return () => clearInterval(interval);
  }, [igUser]);

  // Paste directly from clipboard
  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrl(text);
        setError('');
      }
    } catch (err) {
      setError('Unable to read clipboard. Please paste manually.');
    }
  };

  // Clear input
  const handleClear = () => {
    setUrl('');
    setError('');
    setReelData(null);
  };

  // Fetch reel info from Node backend
  const handleFetch = async (e) => {
    e.preventDefault();
    setError('');
    setReelData(null);

    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      setError('Please paste an Instagram Reel or Post link first.');
      return;
    }

    if (!trimmedUrl.includes('instagram.com/')) {
      setError('Invalid link. Please provide a valid link from instagram.com.');
      return;
    }

    setLoading(true);

    try {
      const response = await fetch(`${API_BASE_URL}/api/reel/info?url=${encodeURIComponent(trimmedUrl)}`);
      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Failed to fetch the Reel. It may be private or unavailable.');
      }

      setReelData(data);
    } catch (err) {
      setError(err.message || 'Error connecting to the backend server. Is port 5000 running?');
    } finally {
      setLoading(false);
    }
  };

  // Calculate Metrics
  const totalComments = comments.length;
  const sentReplies = comments.filter((c) => c.reply?.status === 'SENT').length;
  const uniqueUsers = new Set(comments.map((c) => c.username)).size;
  const successRate = totalComments > 0 ? Math.round((sentReplies / totalComments) * 100) : 100;

  // DM Metrics
  const totalDms = dms.length;
  const totalDownloadedReels = dms.filter((d) => d.hasReel).length;

  const filteredDms = dms.filter((d) => {
    const q = dmSearchQuery.toLowerCase();
    return (d.sender || '').toLowerCase().includes(q) || (d.text || '').toLowerCase().includes(q);
  });

  // Twelve Labs AI Scripts & Descriptions (with 5 dummy categories, 2 reels each)
  const DUMMY_SCRIPT_CATEGORIES = ['Comedy', 'Sports', 'Tech', 'Education', 'Trending'];
  const aiScripts = dms
    .filter((d) => d.hasReel && d.reel?.aiAnalysis)
    .map((d, idx) => ({
      ...d,
      dummyCategory: d.reel?.category || DUMMY_SCRIPT_CATEGORIES[Math.floor(idx / 2) % DUMMY_SCRIPT_CATEGORIES.length],
    }));
  const filteredScripts = aiScripts.filter((d) => {
    if (selectedScriptCategory !== 'All' && d.dummyCategory !== selectedScriptCategory) {
      return false;
    }
    const q = scriptSearchQuery.toLowerCase();
    return (
      (d.sender || '').toLowerCase().includes(q) ||
      (d.text || '').toLowerCase().includes(q) ||
      (d.dummyCategory || '').toLowerCase().includes(q) ||
      (d.reel?.aiAnalysis || '').toLowerCase().includes(q)
    );
  });
  const SCRIPTS_PER_PAGE = 10;
  const totalScriptPages = Math.max(1, Math.ceil(filteredScripts.length / SCRIPTS_PER_PAGE));
  const safeScriptPage = Math.min(scriptPage, totalScriptPages);
  const paginatedScripts = filteredScripts.slice(
    (safeScriptPage - 1) * SCRIPTS_PER_PAGE,
    safeScriptPage * SCRIPTS_PER_PAGE
  );

  // Filtered comments
  const filteredComments = comments.filter((c) => {
    const matchesSearch =
      (c.username || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (c.text || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (c.reply?.category || '').toLowerCase().includes(searchQuery.toLowerCase());

    if (!matchesSearch) return false;

    if (selectedFilter === 'ALL') return true;
    const cat = (c.reply?.category || '').toUpperCase();
    const txt = (c.text || '').toUpperCase();
    return cat === selectedFilter || txt.includes(selectedFilter);
  });

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col justify-between selection:bg-rose-500/30 selection:text-rose-200">
      {/* Top Navbar */}
      <header className="border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur sticky top-0 z-50">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-gradient-to-tr from-rose-500 via-purple-600 to-indigo-600 flex items-center justify-center shadow-md shadow-rose-500/20">
              <Film className="h-5 w-5 text-white" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-bold text-lg tracking-tight text-zinc-100">
                ReelFlow
              </span>
              <span className="text-[10px] font-mono tracking-wider text-zinc-500 uppercase">
                Pro Suite
              </span>
            </div>
          </div>

          {/* Mode Switcher Tabs + Staff Instagram Account Pill */}
          <div className="flex items-center gap-3">
            <Tabs value={activeTab} onValueChange={setActiveTab} className="w-auto">
              <TabsList className="bg-zinc-900 border border-zinc-800">
                <TabsTrigger value="dms" className="gap-2">
                  <MessageCircle className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Direct Messages</span>
                  {totalDms > 0 && (
                    <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-[10px] bg-indigo-950/80 text-indigo-300 border border-indigo-800">
                      {totalDms}
                    </Badge>
                  )}
                </TabsTrigger>
                <TabsTrigger value="scripts" className="gap-2">
                  <Sparkles className="h-3.5 w-3.5 text-purple-400" />
                  <span>AI Scripts</span>
                  {aiScripts.length > 0 && (
                    <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-[10px] bg-purple-950/80 text-purple-300 border border-purple-800">
                      {aiScripts.length}
                    </Badge>
                  )}
                </TabsTrigger>
                <TabsTrigger value="comments" className="gap-2">
                  <MessageSquare className="h-3.5 w-3.5 text-rose-400" />
                  <span>Comment Stream</span>
                  {totalComments > 0 && (
                    <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-[10px] bg-zinc-800 text-zinc-300">
                      {totalComments}
                    </Badge>
                  )}
                </TabsTrigger>
                <TabsTrigger value="downloader" className="gap-2">
                  <Download className="h-3.5 w-3.5 text-zinc-400" />
                  <span>Reel Downloader</span>
                </TabsTrigger>
              </TabsList>
            </Tabs>

            {igUser ? (
              <div className="hidden sm:flex items-center gap-2 bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="text-xs font-medium text-zinc-200">@{igUser}</span>
                <button
                  onClick={handleIgLogout}
                  className="text-[11px] text-zinc-400 hover:text-rose-400 ml-1 transition"
                  title="Disconnect / Switch Instagram Account"
                >
                  Logout
                </button>
              </div>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowLoginModal(true)}
                className="hidden sm:flex border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 text-xs"
              >
                Connect Instagram
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Staff Instagram Login Modal */}
      {showLoginModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <Card className="w-full max-w-md bg-zinc-900 border-zinc-800 text-zinc-100 shadow-2xl">
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="text-lg flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-rose-400" />
                  <span>Connect Your Instagram</span>
                </CardTitle>
                <button
                  onClick={() => setShowLoginModal(false)}
                  className="text-zinc-500 hover:text-zinc-200"
                  title="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <CardDescription className="text-zinc-400 text-xs">
                Log in with your own Instagram account. Your session is saved per-user on the server.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleIgLogin} className="space-y-3">
                <div className="grid grid-cols-2 gap-2 p-1 bg-zinc-950 rounded-lg border border-zinc-800">
                  <button
                    type="button"
                    onClick={() => { setLoginMode('connect'); setLoginError(''); setLoginInfo(''); }}
                    className={`text-xs py-1.5 rounded-md font-medium transition ${loginMode === 'connect' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'}`}
                  >
                    Employee Connect
                  </button>
                  <button
                    type="button"
                    onClick={() => { setLoginMode('admin'); setLoginError(''); setLoginInfo(''); }}
                    className={`text-xs py-1.5 rounded-md font-medium transition ${loginMode === 'admin' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'}`}
                  >
                    1-Time Admin Setup
                  </button>
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Instagram Username</label>
                  <Input
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                    placeholder="e.g. yash_patel"
                    autoComplete="off"
                    disabled={loginLoading}
                    required
                    className="bg-zinc-950 border-zinc-800 text-zinc-100"
                  />
                  <p className="text-[11px] text-zinc-500 mt-1.5">
                    {loginMode === 'connect'
                      ? 'Already set up by Admin? Enter your username to view your live DMs & Comments.'
                      : 'Admin only: opens a Chrome window on the server for 1-time Instagram login.'}
                  </p>
                </div>

                {loginInfo && (
                  <div className="text-xs text-amber-300 bg-amber-950/40 border border-amber-800/60 rounded p-2">
                    {loginInfo}
                  </div>
                )}
                {loginError && (
                  <div className="text-xs text-rose-300 bg-rose-950/40 border border-rose-800/60 rounded p-2">
                    {loginError}
                  </div>
                )}

                <div className="flex items-center justify-between pt-2 gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setShowLoginModal(false)}
                    className="text-xs text-zinc-400 hover:text-zinc-200"
                  >
                    Skip for now
                  </Button>
                  <Button
                    type="submit"
                    disabled={loginLoading}
                    className="bg-gradient-to-r from-rose-500 to-indigo-600 text-white text-xs font-semibold px-5"
                  >
                    {loginLoading
                      ? (loginMode === 'admin' ? 'Waiting for Chrome login...' : 'Connecting...')
                      : (loginMode === 'admin' ? 'Open Chrome Login Window' : 'Connect Account')}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Main Content Area */}
      <main className="max-w-5xl mx-auto px-4 py-8 flex-1 w-full">
        {activeTab === 'dms' ? (
          /* ========================================================== */
          /* LIVE DIRECT MESSAGES & SHARED REELS DASHBOARD               */
          /* ========================================================== */
          <div className="space-y-6">
            {/* Header Hero Banner */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2">
              <div>
                <div className="flex items-center gap-2 mb-2">
                  {backendConnected ? (
                    <>
                      <span className="relative flex h-2.5 w-2.5">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-indigo-500"></span>
                      </span>
                      <Badge variant="success" className="font-mono text-[10px] uppercase tracking-wider bg-indigo-950/80 text-indigo-300 border-indigo-800">
                        DM Monitor Online • Port 5000 Active
                      </Badge>
                    </>
                  ) : (
                    <>
                      <span className="relative flex h-2.5 w-2.5">
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-500"></span>
                      </span>
                      <Badge variant="warning" className="font-mono text-[10px] uppercase tracking-wider">
                        Backend Connecting • Run npm run monitor:dm
                      </Badge>
                    </>
                  )}
                </div>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-zinc-100">
                  Direct Messages & Shared Reels Feed
                </h1>
                <p className="text-zinc-400 text-xs sm:text-sm mt-1">
                  Real-time direct chat stream. Shared Reels are automatically downloaded in 1080p and playable directly on your screen.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={fetchDms}
                  disabled={isRefreshingDms}
                  className="gap-2 border-zinc-800 bg-zinc-900/60 hover:bg-zinc-800"
                >
                  <RefreshCw className={`h-3.5 w-3.5 text-indigo-400 ${isRefreshingDms ? 'animate-spin' : ''}`} />
                  <span>{isRefreshingDms ? 'Syncing...' : 'Sync Messages'}</span>
                </Button>
              </div>
            </div>

            {/* Metric Stat Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
              <Card className="border-zinc-800/80 bg-zinc-900/40">
                <CardHeader className="p-4 pb-2">
                  <div className="flex items-center justify-between text-zinc-400">
                    <span className="text-xs font-medium">Total DMs Received</span>
                    <MessageCircle className="h-4 w-4 text-indigo-400" />
                  </div>
                  <CardTitle className="text-2xl sm:text-3xl font-bold mt-1 text-zinc-100">
                    {totalDms}
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  <p className="text-[11px] text-zinc-500 flex items-center gap-1">
                    <span className="text-emerald-400 font-medium">● 0ms Sensor</span> from Instagram DMs
                  </p>
                </CardContent>
              </Card>

              <Card className="border-zinc-800/80 bg-zinc-900/40">
                <CardHeader className="p-4 pb-2">
                  <div className="flex items-center justify-between text-zinc-400">
                    <span className="text-xs font-medium">Auto-Downloaded Reels</span>
                    <Film className="h-4 w-4 text-emerald-400" />
                  </div>
                  <CardTitle className="text-2xl sm:text-3xl font-bold mt-1 text-emerald-400">
                    {totalDownloadedReels}
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  <p className="text-[11px] text-zinc-500 flex items-center gap-1">
                    <Check className="h-3 w-3 text-emerald-400" /> Saved to downloads folder
                  </p>
                </CardContent>
              </Card>

              <Card className="border-zinc-800/80 bg-zinc-900/40">
                <CardHeader className="p-4 pb-2">
                  <div className="flex items-center justify-between text-zinc-400">
                    <span className="text-xs font-medium">Unique Contacts</span>
                    <Users className="h-4 w-4 text-rose-400" />
                  </div>
                  <CardTitle className="text-2xl sm:text-3xl font-bold mt-1 text-zinc-100">
                    {new Set(dms.map((d) => d.sender)).size}
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  <p className="text-[11px] text-zinc-500 flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3 text-zinc-400" /> Active Instagram senders
                  </p>
                </CardContent>
              </Card>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
              <Input
                placeholder="Search direct messages by sender name or text..."
                value={dmSearchQuery}
                onChange={(e) => setDmSearchQuery(e.target.value)}
                className="pl-10 bg-zinc-900/50 border-zinc-800 text-sm h-10"
              />
            </div>

            {/* DMs Feed List */}
            <div className="space-y-4">
              {filteredDms.map((item) => (
                <Card key={item.id} className="border-zinc-800/80 bg-zinc-900/40 hover:border-zinc-700/80 transition overflow-hidden">
                  <CardContent className="p-4 sm:p-5">
                    {/* Top Sender Bar */}
                    <div className="flex items-center justify-between gap-3 mb-3">
                      <div className="flex items-center gap-2.5">
                        <div className="h-9 w-9 rounded-full bg-gradient-to-tr from-indigo-500 to-purple-600 flex items-center justify-center font-bold text-sm text-white shadow-sm">
                          {(item.sender || 'U').charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <div className="font-semibold text-sm text-zinc-100 flex items-center gap-2">
                            <span>{item.sender}</span>
                            {item.hasReel && (
                              <Badge variant="secondary" className="text-[10px] bg-rose-950/60 text-rose-300 border border-rose-800/60 gap-1">
                                <Film className="h-2.5 w-2.5" /> Shared Reel
                              </Badge>
                            )}
                          </div>
                          <span className="text-[11px] text-zinc-500 flex items-center gap-1">
                            <Clock className="h-3 w-3" /> {item.time || 'Recently'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Message Bubble */}
                    <div className="bg-zinc-950/60 rounded-lg p-3 border border-zinc-800/60 text-sm text-zinc-200">
                      <p className="leading-relaxed whitespace-pre-wrap">{item.text}</p>
                    </div>

                    {/* Shared Reel Player & Card */}
                    {item.hasReel && item.reel && (
                      <div className="mt-4 pt-4 border-t border-zinc-800/60 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                            <Film className="h-3.5 w-3.5 text-rose-400" />
                            <span>1080p Video Player</span>
                          </span>
                          <div className="flex items-center gap-2">
                            {item.reel.fileSizeMB && (
                              <Badge variant="outline" className="text-[11px] border-zinc-800 font-mono text-zinc-400">
                                {item.reel.fileSizeMB} MB
                              </Badge>
                            )}
                            <a
                              href={item.reel.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 transition"
                            >
                              <span>Instagram</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        </div>

                        {/* Side-by-Side Split: 9:16 Video Player + Twelve Labs AI Breakdown */}
                        <div className="flex flex-col md:flex-row gap-4 items-stretch">
                          {/* Left Column: Compact 9:16 Vertical Reel Player */}
                          <div className="w-full max-w-[280px] md:w-[270px] shrink-0 mx-auto md:mx-0">
                            <div className="rounded-xl overflow-hidden bg-black border border-zinc-800/80 shadow-lg aspect-[9/16] md:h-[480px] flex items-center justify-center">
                              <video
                                controls
                                preload="metadata"
                                src={`${API_BASE_URL}/downloads/${item.reel.fileName}`}
                                className="w-full h-full object-contain"
                              />
                            </div>
                          </div>

                          {/* Right Column: Twelve Labs Pegasus AI Analysis */}
                          <div className="flex-1 min-w-0 flex flex-col">
                            {item.reel.aiAnalysis ? (
                              <div className="rounded-xl bg-zinc-950/90 border border-purple-900/40 flex flex-col md:h-[480px] max-h-[480px] shadow-inner overflow-hidden">
                                <div className="px-4 py-3 border-b border-zinc-800/80 bg-zinc-900/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Sparkles className="h-4 w-4 text-purple-400 shrink-0" />
                                    <span className="font-semibold text-sm text-purple-300 truncate">
                                      AI Script & Breakdown
                                    </span>
                                    <Badge variant="secondary" className="text-[10px] bg-purple-950/60 text-purple-300 border border-purple-800/60 shrink-0">
                                      Pegasus
                                    </Badge>
                                  </div>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleCopyScript(item.id, item.reel.aiAnalysis)}
                                    className="h-7 text-xs gap-1.5 border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white shrink-0"
                                  >
                                    {copiedScriptId === item.id ? (
                                      <>
                                        <Check className="h-3 w-3 text-emerald-400" />
                                        <span className="text-emerald-400">Copied!</span>
                                      </>
                                    ) : (
                                      <>
                                        <Clipboard className="h-3 w-3 text-zinc-400" />
                                        <span>Copy Script</span>
                                      </>
                                    )}
                                  </Button>
                                </div>

                                {/* Formatted Script Body */}
                                <div className="flex-1 overflow-y-auto p-4 space-y-2 selection:bg-purple-500/30">
                                  {renderFormattedAnalysis(item.reel.aiAnalysis)}
                                </div>
                              </div>
                            ) : item.reel.aiStatus === 'ANALYZING...' ? (
                              <div className="h-full min-h-[160px] p-5 rounded-xl bg-zinc-950/80 border border-purple-900/40 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-3">
                                  <RefreshCw className="h-4 w-4 text-purple-400 animate-spin shrink-0" />
                                  <div className="text-xs">
                                    <span className="font-semibold text-purple-300">Twelve Labs AI Analyzing Video...</span>
                                    <p className="text-zinc-500 text-[11px] mt-1 leading-relaxed">
                                      Pegasus 1.5 is indexing motion, scenes, and transcribing speech. Script will appear in ~10s.
                                    </p>
                                  </div>
                                </div>
                                <span className="relative flex h-2 w-2 shrink-0">
                                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-purple-400 opacity-75"></span>
                                  <span className="relative inline-flex rounded-full h-2 w-2 bg-purple-500"></span>
                                </span>
                              </div>
                            ) : (
                              <div className="h-full min-h-[160px] p-5 rounded-xl bg-zinc-950/80 border border-zinc-800 flex items-start gap-3">
                                <Sparkles className="h-4 w-4 text-zinc-500 mt-0.5 shrink-0" />
                                <div className="text-xs space-y-1.5">
                                  <span className="font-semibold text-zinc-300">Twelve Labs AI Engine Connected</span>
                                  <p className="text-zinc-500 leading-relaxed text-[11px]">
                                    Configured with your API key. Shared Reels will automatically generate full scene breakdowns and transcripts.
                                  </p>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}

              {filteredDms.length === 0 && (
                <div className="text-center py-16 bg-zinc-900/20 border border-zinc-800/80 rounded-xl space-y-3">
                  <div className="h-12 w-12 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center mx-auto text-zinc-500">
                    <MessageCircle className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-200">No direct messages logged yet</h3>
                    <p className="text-xs text-zinc-500 max-w-sm mx-auto mt-1">
                      {dmSearchQuery
                        ? 'No direct messages match your search term.'
                        : 'When someone messages you or shares a Reel, it will stream here live and play automatically.'}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : activeTab === 'scripts' ? (
          /* ========================================================== */
          /* TWELVE LABS AI SCRIPTS & DESCRIPTIONS TAB                  */
          /* ========================================================== */
          <div className="space-y-6">
            {/* Header Hero Banner */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2">
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <Badge variant="outline" className="border-purple-800 bg-purple-950/50 text-purple-300 text-[11px] font-mono uppercase tracking-wider gap-1.5 px-2.5 py-0.5">
                    <Sparkles className="h-3 w-3 text-purple-400" />
                    Twelve Labs Pegasus AI • {aiScripts.length} Scripts
                  </Badge>
                </div>
                <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
                  Reels & AI Scripts
                </h1>
                <p className="text-zinc-400 text-sm mt-1">
                  Compact table of all Reels with their sender and Twelve Labs AI breakdown. Click <span className="text-purple-300 font-medium">View Script</span> or any thumbnail to watch & read.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => fetchDms(true)}
                disabled={isRefreshingDms}
                className="gap-2 border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 self-start sm:self-auto"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingDms ? 'animate-spin' : ''}`} />
                <span>Refresh Scripts</span>
              </Button>
            </div>

            {/* Search Bar + Category Filter Dropdown */}
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
                <Input
                  type="text"
                  value={scriptSearchQuery}
                  onChange={(e) => {
                    setScriptSearchQuery(e.target.value);
                    setScriptPage(1);
                  }}
                  placeholder="Search Reels or AI scripts by hook, topic, or sender..."
                  className="pl-10 bg-zinc-900/60 border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-500"
                />
              </div>

              <div className="relative sm:w-56 shrink-0">
                <SlidersHorizontal className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-purple-400 pointer-events-none" />
                <select
                  value={selectedScriptCategory}
                  onChange={(e) => {
                    setSelectedScriptCategory(e.target.value);
                    setScriptPage(1);
                  }}
                  className="w-full h-10 pl-9 pr-8 rounded-md bg-zinc-900/80 border border-zinc-800 text-sm text-zinc-100 focus:outline-none focus:ring-2 focus:ring-purple-500/50 focus:border-purple-500 cursor-pointer"
                >
                  {['All', ...DUMMY_SCRIPT_CATEGORIES].map((cat) => {
                    const count = cat === 'All'
                      ? aiScripts.length
                      : aiScripts.filter((s) => s.dummyCategory === cat).length;
                    return (
                      <option key={cat} value={cat} className="bg-zinc-950 text-zinc-100">
                        {cat === 'All' ? `All Categories (${count})` : `${cat} (${count})`}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            {/* Reels & AI Scripts Table */}
            {paginatedScripts.length > 0 ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 backdrop-blur overflow-hidden shadow-lg">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-zinc-800/80 bg-zinc-950/60 text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                          <th className="py-3 px-4 w-12">#</th>
                          <th className="py-3 px-4 w-24">Reel</th>
                          <th className="py-3 px-4">Reel Name & Sent By</th>
                          <th className="py-3 px-4 whitespace-nowrap">Category</th>
                          <th className="py-3 px-4 whitespace-nowrap hidden sm:table-cell">Time</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/60">
                        {paginatedScripts.map((item, idx) => {
                          const rowNumber = (safeScriptPage - 1) * SCRIPTS_PER_PAGE + idx + 1;
                          return (
                            <tr
                              key={item.id}
                              className="hover:bg-zinc-900/70 transition group"
                            >
                              <td className="py-3 px-4 text-xs font-mono text-zinc-500">
                                {rowNumber}
                              </td>
                              <td className="py-3 px-4">
                                <button
                                  type="button"
                                  onClick={() => setSelectedScriptReel(item)}
                                  className="relative w-16 h-16 rounded-lg overflow-hidden bg-black border border-zinc-800 hover:border-purple-500/70 shadow-sm block shrink-0 transition"
                                  title="Watch Reel & View Script"
                                >
                                  <video
                                    muted
                                    playsInline
                                    preload="metadata"
                                    src={`${API_BASE_URL}/downloads/${item.reel.fileName}`}
                                    className="w-full h-full object-cover"
                                  />
                                  <span className="absolute inset-0 bg-black/25 group-hover:bg-black/10 flex items-center justify-center transition">
                                    <Film className="h-4 w-4 text-white/90 drop-shadow" />
                                  </span>
                                </button>
                              </td>
                              <td className="py-3 px-4 min-w-[200px]">
                                <p className="text-sm font-semibold text-zinc-100 leading-snug">
                                  {getReelTitle(item)}
                                </p>
                                <div className="flex flex-wrap items-center gap-2 mt-1">
                                  <Badge variant="secondary" className="text-[11px] bg-indigo-950/60 text-indigo-300 border border-indigo-800/60 font-medium">
                                    Sent by @{item.sender || 'Unknown'}
                                  </Badge>
                                  {item.reel?.shortcode && (
                                    <span className="text-[11px] font-mono text-zinc-500">
                                      {item.reel.shortcode}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-4 whitespace-nowrap">
                                <Badge variant="outline" className="text-[11px] border-purple-800/60 bg-purple-950/40 text-purple-300">
                                  {item.dummyCategory}
                                </Badge>
                              </td>
                              <td className="py-3 px-4 text-xs text-zinc-400 whitespace-nowrap hidden sm:table-cell">
                                <span className="inline-flex items-center gap-1.5">
                                  <Clock className="h-3 w-3 text-zinc-500" />
                                  {item.time || (item.timestamp ? new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Recently')}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-2">
                                  <Button
                                    size="sm"
                                    onClick={() => setSelectedScriptReel(item)}
                                    className="h-8 text-xs gap-1.5 bg-purple-600 hover:bg-purple-500 text-white shadow-sm"
                                  >
                                    <Sparkles className="h-3.5 w-3.5" />
                                    <span>View Script</span>
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleCopyScript(item.id, item.reel.aiAnalysis)}
                                    className="h-8 px-2.5 text-xs border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-zinc-300 hover:text-white"
                                    title="Copy Script"
                                  >
                                    {copiedScriptId === item.id ? (
                                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                                    ) : (
                                      <Clipboard className="h-3.5 w-3.5 text-zinc-400" />
                                    )}
                                  </Button>
                                  {item.reel?.url && (
                                    <a
                                      href={item.reel.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="h-8 px-2.5 text-xs text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 rounded-md bg-zinc-950 border border-zinc-800 hover:bg-zinc-800 transition"
                                      title="Open on Instagram"
                                    >
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </a>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Pagination Bar */}
                {totalScriptPages > 1 && (
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-zinc-800/80">
                    <span className="text-xs text-zinc-400">
                      Page <span className="text-zinc-100 font-semibold">{safeScriptPage}</span> of{' '}
                      <span className="text-zinc-100 font-semibold">{totalScriptPages}</span> • {filteredScripts.length} Reels
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={safeScriptPage <= 1}
                        onClick={() => setScriptPage((p) => Math.max(1, p - 1))}
                        className="h-8 text-xs border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 disabled:opacity-40"
                      >
                        Previous
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={safeScriptPage >= totalScriptPages}
                        onClick={() => setScriptPage((p) => Math.min(totalScriptPages, p + 1))}
                        className="h-8 text-xs border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 disabled:opacity-40"
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-16 bg-zinc-900/20 border border-zinc-800/80 rounded-xl space-y-3">
                <div className="h-12 w-12 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center mx-auto text-purple-400">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-zinc-200">No AI scripts generated yet</h3>
                  <p className="text-xs text-zinc-500 max-w-sm mx-auto mt-1">
                    {scriptSearchQuery
                      ? 'No Reels or AI scripts match your search query.'
                      : 'When a shared Reel finishes Twelve Labs Pegasus analysis, it will appear here.'}
                  </p>
                </div>
              </div>
            )}

            {/* Reel Preview Modal (opened when clicking any description) */}
            {selectedScriptReel && (
              <div
                onClick={() => setSelectedScriptReel(null)}
                className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="max-w-4xl w-full bg-zinc-950 border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl"
                >
                  <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between gap-3 bg-zinc-900/50">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Film className="h-4 w-4 text-rose-400 shrink-0" />
                      <span className="font-semibold text-sm text-zinc-100 truncate">
                        Reel from @{selectedScriptReel.sender || 'Unknown'}
                      </span>
                      {selectedScriptReel.text && (
                        <span className="text-xs text-zinc-400 truncate hidden sm:inline">
                          • {selectedScriptReel.text}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {selectedScriptReel.reel?.url && (
                        <a
                          href={selectedScriptReel.reel.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 transition"
                        >
                          <span>Instagram</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      <button
                        onClick={() => setSelectedScriptReel(null)}
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
                        aria-label="Close Reel preview"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="p-5 flex flex-col md:flex-row gap-4 items-stretch max-h-[80vh] overflow-y-auto">
                    <div className="w-full max-w-[280px] md:w-[270px] shrink-0 mx-auto md:mx-0">
                      <div className="rounded-xl overflow-hidden bg-black border border-zinc-800/80 shadow-lg aspect-[9/16] md:h-[460px] flex items-center justify-center">
                        <video
                          controls
                          autoPlay
                          preload="metadata"
                          src={`${API_BASE_URL}/downloads/${selectedScriptReel.reel.fileName}`}
                          className="w-full h-full object-contain"
                        />
                      </div>
                    </div>

                    <div className="flex-1 min-w-0 flex flex-col rounded-xl bg-zinc-900/40 border border-purple-900/40 md:h-[460px] overflow-hidden">
                      <div className="px-4 py-3 border-b border-zinc-800/80 flex items-center justify-between gap-2 shrink-0">
                        <div className="flex items-center gap-2">
                          <Sparkles className="h-4 w-4 text-purple-400" />
                          <span className="font-semibold text-sm text-purple-300">
                            AI Script & Breakdown
                          </span>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleCopyScript(selectedScriptReel.id, selectedScriptReel.reel.aiAnalysis)}
                          className="h-7 text-xs gap-1.5 border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white"
                        >
                          {copiedScriptId === selectedScriptReel.id ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" />
                              <span className="text-emerald-400">Copied!</span>
                            </>
                          ) : (
                            <>
                              <Clipboard className="h-3 w-3 text-zinc-400" />
                              <span>Copy Script</span>
                            </>
                          )}
                        </Button>
                      </div>
                      <div className="flex-1 overflow-y-auto p-4 space-y-2 selection:bg-purple-500/30">
                        {renderFormattedAnalysis(selectedScriptReel.reel.aiAnalysis)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : activeTab === 'comments' ? (
          /* ========================================================== */
          /* SHADCN LIVE REEL COMMENTS DASHBOARD                        */
          /* ========================================================== */
          <div className="space-y-6">
            {/* Header Hero Banner */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2">
              <div>
                <div className="flex items-center gap-2 mb-2">
                  {backendConnected ? (
                    <>
                      <span className="relative flex h-2.5 w-2.5">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
                      </span>
                      <Badge variant="success" className="font-mono text-[10px] uppercase tracking-wider">
                        Live Stream Active • Zero Clicks
                      </Badge>
                    </>
                  ) : (
                    <>
                      <span className="relative flex h-2.5 w-2.5">
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-500"></span>
                      </span>
                      <Badge variant="warning" className="font-mono text-[10px] uppercase tracking-wider">
                        Backend Offline • Start server or restart monitor
                      </Badge>
                    </>
                  )}
                </div>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-zinc-100">
                  Instagram Comment & Auto-Reply Stream
                </h1>
                <p className="text-zinc-400 text-xs sm:text-sm mt-1">
                  Real-time direct notification feed from Meta backend. Nested replies post silently via GraphQL.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={fetchComments}
                  disabled={isRefreshing}
                  className="gap-2 border-zinc-800 bg-zinc-900/60 hover:bg-zinc-800"
                >
                  <RefreshCw className={`h-3.5 w-3.5 text-rose-400 ${isRefreshing ? 'animate-spin' : ''}`} />
                  <span>{isRefreshing ? 'Syncing...' : 'Sync Stream'}</span>
                </Button>
              </div>
            </div>

            {/* 3 Metric Stat Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
              <Card className="border-zinc-800/80 bg-zinc-900/40">
                <CardHeader className="p-4 pb-2">
                  <div className="flex items-center justify-between text-zinc-400">
                    <span className="text-xs font-medium">Total Comments</span>
                    <MessageCircle className="h-4 w-4 text-zinc-500" />
                  </div>
                  <CardTitle className="text-2xl sm:text-3xl font-bold mt-1 text-zinc-100">
                    {totalComments}
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  <p className="text-[11px] text-zinc-500 flex items-center gap-1">
                    <span className="text-emerald-400 font-medium">● 100% indexed</span> from Reel
                  </p>
                </CardContent>
              </Card>

              <Card className="border-zinc-800/80 bg-zinc-900/40">
                <CardHeader className="p-4 pb-2">
                  <div className="flex items-center justify-between text-zinc-400">
                    <span className="text-xs font-medium">Auto-Replies</span>
                    <Send className="h-4 w-4 text-emerald-400" />
                  </div>
                  <CardTitle className="text-2xl sm:text-3xl font-bold mt-1 text-emerald-400">
                    {sentReplies}
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  <p className="text-[11px] text-zinc-500 flex items-center gap-1">
                    <Check className="h-3 w-3 text-emerald-400" /> Nested on Instagram
                  </p>
                </CardContent>
              </Card>

              <Card className="border-zinc-800/80 bg-zinc-900/40">
                <CardHeader className="p-4 pb-2">
                  <div className="flex items-center justify-between text-zinc-400">
                    <span className="text-xs font-medium">Commenters</span>
                    <Users className="h-4 w-4 text-amber-400" />
                  </div>
                  <CardTitle className="text-2xl sm:text-3xl font-bold mt-1 text-amber-400">
                    {uniqueUsers}
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  <p className="text-[11px] text-zinc-500">
                    Unique profiles
                  </p>
                </CardContent>
              </Card>
            </div>

            {/* Filter and Search Bar */}
            <div className="space-y-3 pt-2">
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
                  <Input
                    type="text"
                    placeholder="Search by @username, comment text, or trigger keyword..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-9 pr-9 bg-zinc-900/50 border-zinc-800 focus-visible:ring-rose-500"
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Filter Pills */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 shrink-0">
                  {['ALL', 'COLLAB', 'LINK', 'PRICE', 'INFO', 'GENERAL'].map((filter) => (
                    <button
                      key={filter}
                      onClick={() => setSelectedFilter(filter)}
                      className={`text-xs px-3 py-1.5 rounded-lg font-medium transition cursor-pointer shrink-0 ${selectedFilter === filter
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40 shadow-sm'
                        : 'bg-zinc-900/60 text-zinc-400 border border-zinc-800/80 hover:bg-zinc-800 hover:text-zinc-200'
                        }`}
                    >
                      {filter}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Live Comment Stream Feed */}
            <div className="space-y-3">
              {filteredComments.map((c, index) => {
                const isNew = c.type === 'NEW';
                const lower = (c.text || '').toLowerCase();
                const matchedTrigger =
                  c.reply?.category ||
                  ['link', 'collab', 'hello', 'send', 'hi', 'price', 'dm'].find((kw) => lower.includes(kw));

                const replyStatus = c.reply?.status || 'PENDING';

                return (
                  <Card
                    key={c.commentId || c.timestamp || index}
                    className={`border transition duration-200 bg-zinc-900/30 hover:bg-zinc-900/60 ${isNew ? 'border-zinc-700/80 shadow-md shadow-zinc-950/50' : 'border-zinc-800/70'
                      }`}
                  >
                    <div className="p-4 sm:p-5 space-y-3.5">
                      {/* Top Row: User Avatar & Actions */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          {/* User Avatar Initial */}
                          <div className="h-10 w-10 rounded-full bg-gradient-to-tr from-rose-500 via-purple-600 to-indigo-600 flex items-center justify-center text-white font-bold text-sm shadow-inner shrink-0">
                            {c.username ? c.username.replace('@', '').charAt(0).toUpperCase() : 'U'}
                          </div>

                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-zinc-100 text-sm">
                                {c.username}
                              </span>
                              {isNew ? (
                                <Badge variant="success" className="text-[10px] py-0 px-1.5">
                                  NEW
                                </Badge>
                              ) : (
                                <Badge variant="secondary" className="text-[10px] py-0 px-1.5 text-zinc-400">
                                  INDEXED
                                </Badge>
                              )}
                            </div>

                            {c.time && (
                              <div className="flex items-center gap-1 text-[11px] text-zinc-500 mt-0.5">
                                <Clock className="h-3 w-3" />
                                <span>{c.time}</span>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* View Reel External Link */}
                        {c.reelUrl && (
                          <a
                            href={c.reelUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-200 bg-zinc-900 border border-zinc-800 hover:border-zinc-700 px-2.5 py-1.5 rounded-lg transition"
                          >
                            <span>View Reel</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>

                      {/* Comment Body */}
                      <div className="bg-zinc-950/80 border border-zinc-800/80 rounded-lg p-3 text-sm text-zinc-200 leading-relaxed font-normal">
                        "{c.text}"
                      </div>

                      {/* Nested Auto-Reply Thread Box */}
                      <div className="rounded-lg bg-zinc-950/40 border border-zinc-800/60 p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {/* Trigger Category Badge */}
                            {matchedTrigger && (
                              <Badge variant="warning" className="gap-1 text-[11px]">
                                <Zap className="h-3 w-3" />
                                <span>Trigger: {String(matchedTrigger).toUpperCase()}</span>
                              </Badge>
                            )}

                            {/* Status Badge */}
                            {replyStatus === 'SENT' && (
                              <Badge variant="success" className="gap-1 text-[11px]">
                                <CheckCircle2 className="h-3 w-3" />
                                <span>Reply Delivered</span>
                              </Badge>
                            )}

                            {replyStatus === 'PENDING' && (
                              <Badge variant="info" className="gap-1 text-[11px]">
                                <span className="h-1.5 w-1.5 rounded-full bg-blue-400 animate-ping"></span>
                                <span>Replying in ~11-15s</span>
                              </Badge>
                            )}

                            {replyStatus === 'FAILED' && (
                              <Badge variant="destructive" className="gap-1 text-[11px]">
                                <AlertCircle className="h-3 w-3" />
                                <span>Reply Failed</span>
                              </Badge>
                            )}
                          </div>

                          {c.reply?.sentAt && (
                            <span className="text-[11px] text-zinc-500 font-mono">
                              Sent at {c.reply.sentAt}
                            </span>
                          )}
                        </div>

                        {/* Reply Text Preview */}
                        {c.reply?.text ? (
                          <div className="text-xs text-zinc-300 pl-2 border-l-2 border-emerald-500/50 italic py-0.5">
                            "{c.reply.text}"
                          </div>
                        ) : (
                          <div className="text-xs text-zinc-500 italic">
                            Waiting for queue to process...
                          </div>
                        )}

                        {/* Private DM Delivery Preview */}
                        {c.dm && (
                          <div className="pt-2 mt-2 border-t border-zinc-800/60">
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                              <Badge variant={c.dm.status === 'SENT' ? 'purple' : 'destructive'} className="gap-1 text-[11px]">
                                <Send className="h-3 w-3" />
                                <span>{c.dm.status === 'SENT' ? 'Private DM Delivered 📩' : 'DM Delivery Failed'}</span>
                              </Badge>
                              {c.dm.sentAt && (
                                <span className="text-[11px] text-zinc-500 font-mono">
                                  Sent at {c.dm.sentAt}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-purple-300 pl-2 border-l-2 border-purple-500/50 italic py-0.5 whitespace-pre-line">
                              "{c.dm.text}"
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </Card>
                );
              })}

              {/* Empty State */}
              {filteredComments.length === 0 && (
                <div className="text-center py-16 bg-zinc-900/20 border border-zinc-800/80 rounded-xl space-y-3">
                  <div className="h-12 w-12 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center mx-auto text-zinc-500">
                    <MessageSquare className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-200">No comments found</h3>
                    <p className="text-xs text-zinc-500 max-w-sm mx-auto mt-1">
                      {searchQuery
                        ? 'No comments match your search filter. Try clearing the search.'
                        : 'Comments posted on your Reel will stream here in real time.'}
                    </p>
                  </div>
                  {searchQuery && (
                    <Button variant="outline" size="sm" onClick={() => setSearchQuery('')}>
                      Clear Search
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* ========================================================== */
          /* SHADCN REEL DOWNLOADER (100% UNTOUCHED LOGIC)              */
          /* ========================================================== */
          <div className="space-y-8 max-w-3xl mx-auto">
            {/* Hero Section */}
            <div className="text-center space-y-3">
              <Badge variant="outline" className="gap-1.5 px-3 py-1 bg-zinc-900/60 border-zinc-800 text-zinc-300">
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                <span>Fast, Clean & High Definition MP4</span>
              </Badge>
              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
                Instagram Reel <span className="text-transparent bg-clip-text bg-gradient-to-r from-rose-500 via-purple-500 to-indigo-500">Downloader</span>
              </h1>
              <p className="text-zinc-400 text-xs sm:text-sm max-w-md mx-auto">
                Paste any public Instagram reel or video URL below to stream and save it in full 1080p quality.
              </p>
            </div>

            {/* Input Card */}
            <Card className="border-zinc-800 bg-zinc-900/60 shadow-xl">
              <CardContent className="p-4 sm:p-5">
                <form onSubmit={handleFetch} className="flex flex-col sm:flex-row gap-3">
                  <div className="relative flex-1 flex items-center">
                    <LinkIcon className="absolute left-3.5 h-4 w-4 text-zinc-500" />
                    <Input
                      type="text"
                      placeholder="Paste Reel link (e.g. https://www.instagram.com/reel/C...)"
                      value={url}
                      onChange={(e) => {
                        setUrl(e.target.value);
                        if (error) setError('');
                      }}
                      className="pl-10 pr-20 bg-zinc-950 border-zinc-800 h-11"
                    />
                    <div className="absolute right-2 flex items-center gap-1">
                      {url ? (
                        <button
                          type="button"
                          onClick={handleClear}
                          className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition"
                          title="Clear input"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      ) : (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={handlePaste}
                          className="h-7 px-2.5 text-xs gap-1 text-zinc-300 bg-zinc-800 hover:bg-zinc-700"
                        >
                          <Clipboard className="h-3 w-3" />
                          <span>Paste</span>
                        </Button>
                      )}
                    </div>
                  </div>

                  <Button
                    type="submit"
                    disabled={loading}
                    variant="gradient"
                    className="h-11 px-6 font-semibold"
                  >
                    {loading ? (
                      <>
                        <div className="h-4 w-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                        <span>Fetching...</span>
                      </>
                    ) : (
                      <>
                        <Download className="h-4 w-4" />
                        <span>Fetch Reel</span>
                      </>
                    )}
                  </Button>
                </form>

                {error && (
                  <div className="mt-3 flex items-center gap-2 text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 px-3.5 py-2.5 rounded-lg">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Video Result Preview Card */}
            {reelData && (
              <Card className="border-zinc-800 bg-zinc-900/80 shadow-2xl overflow-hidden animate-in fade-in duration-300">
                <div className="flex flex-col sm:flex-row">
                  {/* Thumbnail */}
                  <div className="relative sm:w-64 h-80 bg-zinc-950 shrink-0 border-b sm:border-b-0 sm:border-r border-zinc-800">
                    <img
                      src={reelData.thumbnail}
                      alt="Thumbnail"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-zinc-950/80 via-transparent to-transparent flex items-end p-3">
                      <Badge variant="secondary" className="bg-black/70 backdrop-blur text-white text-[10px]">
                        HD Media
                      </Badge>
                    </div>
                  </div>

                  {/* Details & Actions */}
                  <div className="flex-1 p-6 flex flex-col justify-between space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-emerald-400"></span>
                        <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                          Ready for Download
                        </span>
                      </div>

                      {reelData.owner && (
                        <div className="text-sm font-semibold text-rose-400">
                          @{reelData.owner}
                        </div>
                      )}

                      <p className="text-zinc-300 text-xs sm:text-sm line-clamp-3 leading-relaxed">
                        {reelData.caption || 'Instagram Reel Media'}
                      </p>
                    </div>

                    <div className="space-y-2.5 pt-4">
                      <a
                        href={`${API_BASE_URL}/api/reel/download?videoUrl=${encodeURIComponent(reelData.videoUrl)}`}
                        className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm py-3 px-4 rounded-lg flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 transition cursor-pointer"
                      >
                        <Download className="h-4 w-4" />
                        <span>Download MP4 Video</span>
                      </a>

                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleClear}
                        className="w-full text-xs text-zinc-400 hover:text-zinc-200"
                      >
                        Download Another Reel
                      </Button>
                    </div>
                  </div>
                </div>
              </Card>
            )}

            {/* Feature Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <Card className="border-zinc-800/80 bg-zinc-900/30 p-4">
                <Zap className="h-4 w-4 text-amber-400 mb-2" />
                <h4 className="text-xs font-semibold text-zinc-200">Instant Streaming</h4>
                <p className="text-[11px] text-zinc-400 mt-1">Direct CDN pipe ensures immediate downloads.</p>
              </Card>
              <Card className="border-zinc-800/80 bg-zinc-900/30 p-4">
                <CheckCircle2 className="h-4 w-4 text-rose-400 mb-2" />
                <h4 className="text-xs font-semibold text-zinc-200">1080p Resolution</h4>
                <p className="text-[11px] text-zinc-400 mt-1">Preserves highest available audio and video bitrate.</p>
              </Card>
              <Card className="border-zinc-800/80 bg-zinc-900/30 p-4">
                <ShieldCheck className="h-4 w-4 text-purple-400 mb-2" />
                <h4 className="text-xs font-semibold text-zinc-200">No Account Required</h4>
                <p className="text-[11px] text-zinc-400 mt-1">Fully private, no personal data captured.</p>
              </Card>
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-zinc-900 py-6 text-center text-xs text-zinc-600">
        <p>Built with React & Node.js • ManyChat-Style Comment Monitor & Reel Downloader</p>
      </footer>
    </div>
  );
}
