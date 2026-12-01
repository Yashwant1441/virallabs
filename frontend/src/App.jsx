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

  const handleCopyScript = (id, text) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedScriptId(id);
    setTimeout(() => setCopiedScriptId(null), 2500);
  };

  // Fetch direct messages from backend /api/dms
  const fetchDms = async () => {
    try {
      setIsRefreshingDms(true);
      const res = await fetch(`${API_BASE_URL}/api/dms`);
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.dms)) {
          setDms([...data.dms].reverse());
          setBackendConnected(true);
        }
      }
    } catch (e) {
    } finally {
      setTimeout(() => setIsRefreshingDms(false), 500);
    }
  };

  // Fetch comments from backend /api/comments
  const fetchComments = async () => {
    try {
      setIsRefreshing(true);
      const res = await fetch(`${API_BASE_URL}/api/comments`);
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
    fetchComments();
    fetchDms();
    const interval = setInterval(() => {
      fetchComments();
      fetchDms();
    }, 3000);
    return () => clearInterval(interval);
  }, []);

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

          {/* Mode Switcher Tabs */}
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
        </div>
      </header>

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

                        {/* Direct Video Stream Player */}
                        <div className="rounded-lg overflow-hidden bg-black border border-zinc-800/80 shadow-md">
                          <video
                            controls
                            preload="metadata"
                            src={`${API_BASE_URL}/downloads/${item.reel.fileName}`}
                            className="w-full max-h-[460px] object-contain"
                          />
                        </div>

                        {/* Twelve Labs Pegasus AI Analysis Section */}
                        {item.reel.aiAnalysis ? (
                          <div className="rounded-lg bg-zinc-950 border border-purple-900/40 p-4 space-y-3 shadow-inner">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-zinc-800/80">
                              <div className="flex items-center gap-2">
                                <Sparkles className="h-4 w-4 text-purple-400" />
                                <span className="font-semibold text-sm text-purple-300">
                                  Twelve Labs Pegasus AI Script & Breakdown
                                </span>
                                <Badge variant="secondary" className="text-[10px] bg-purple-950/60 text-purple-300 border border-purple-800/60">
                                  Auto-Generated
                                </Badge>
                              </div>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleCopyScript(item.id, item.reel.aiAnalysis)}
                                className="h-7 text-xs gap-1.5 border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white"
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
                            <div className="text-xs text-zinc-300 leading-relaxed font-sans whitespace-pre-line p-3.5 bg-zinc-900/60 rounded-md border border-zinc-800/80 max-h-[400px] overflow-y-auto selection:bg-purple-500/30">
                              {item.reel.aiAnalysis}
                            </div>
                          </div>
                        ) : item.reel.aiStatus === 'ANALYZING...' ? (
                          <div className="p-4 rounded-lg bg-zinc-950/80 border border-purple-900/40 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5">
                              <RefreshCw className="h-4 w-4 text-purple-400 animate-spin" />
                              <div className="text-xs">
                                <span className="font-semibold text-purple-300">Twelve Labs AI Analyzing Video...</span>
                                <p className="text-zinc-500 text-[11px] mt-0.5">
                                  Pegasus 1.5 is indexing motion, scenes, and transcribing speech. Script will appear in ~10s.
                                </p>
                              </div>
                            </div>
                            <span className="relative flex h-2 w-2">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-purple-400 opacity-75"></span>
                              <span className="relative inline-flex rounded-full h-2 w-2 bg-purple-500"></span>
                            </span>
                          </div>
                        ) : (
                          <div className="p-3.5 rounded-lg bg-zinc-950/80 border border-zinc-800 flex items-start gap-3">
                            <Sparkles className="h-4 w-4 text-zinc-500 mt-0.5 shrink-0" />
                            <div className="text-xs space-y-1">
                              <span className="font-semibold text-zinc-300">Twelve Labs AI Engine Connected</span>
                              <p className="text-zinc-500 leading-relaxed text-[11px]">
                                Configured with your API key. Shared Reels will automatically generate full scene breakdowns and transcripts.
                              </p>
                            </div>
                          </div>
                        )}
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
                      className={`text-xs px-3 py-1.5 rounded-lg font-medium transition cursor-pointer shrink-0 ${
                        selectedFilter === filter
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
                    className={`border transition duration-200 bg-zinc-900/30 hover:bg-zinc-900/60 ${
                      isNew ? 'border-zinc-700/80 shadow-md shadow-zinc-950/50' : 'border-zinc-800/70'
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
