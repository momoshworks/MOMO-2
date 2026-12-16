import React, { useState, useMemo } from 'react';
import {
  Search,
  ExternalLink,
  Plus,
  Star,
  X,
  Globe,
  Trash2,
  Copy,
  Check,
  LayoutGrid,
  List,
  Zap,
  ShieldCheck,
  Lock,
} from 'lucide-react';
import { USEFUL_WEBSITES, CATEGORIES, UsefulWebsite } from '../data/usefulWebsites';
import publicApisRaw from '../data/publicApis.json';

export type Theme = 'dark' | 'light';
export type Language = 'ar' | 'en';

interface PublicApiEntry {
  name: string;
  url: string;
  desc: string;
  auth: string;
  https: boolean;
  cors: string;
  category: string;
}

const PUBLIC_APIS = publicApisRaw as PublicApiEntry[];

interface UsefulToolsHubProps {
  theme?: Theme;
  lang?: Language;
  onUsePromptInChat?: (prompt: string) => void;
}

export const UsefulToolsHub: React.FC<UsefulToolsHubProps> = ({
  theme = 'dark',
  lang = 'ar',
  onUsePromptInChat,
}) => {
  const isDark = theme === 'dark';
  const [hubTab, setHubTab] = useState<'websites' | 'apis'>('websites');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [apiCategory, setApiCategory] = useState<string>('all');
  const [onlyNoAuth, setOnlyNoAuth] = useState(false);
  const [apiLimit, setApiLimit] = useState(60);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [copiedSiteId, setCopiedSiteId] = useState<string | null>(null);

  const copySiteUrl = (url: string, id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(url);
    setCopiedSiteId(id);
    setTimeout(() => setCopiedSiteId(null), 2000);
  };

  const openExternalUrl = async (url: string, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    try {
      const res = await fetch('/api/system/open_url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      if (res.ok) return;
    } catch {}
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('NEXUSHUB_FAVORITE_SITES');
      return saved ? JSON.parse(saved) : ['ai-gemini', 'dev-github', 'des-figma', 'prod-notion'];
    } catch {
      return ['ai-gemini', 'dev-github', 'des-figma', 'prod-notion'];
    }
  });

  const [customSites, setCustomSites] = useState<UsefulWebsite[]>(() => {
    try {
      const saved = localStorage.getItem('NEXUSHUB_CUSTOM_SITES');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newSiteName, setNewSiteName] = useState('');
  const [newSiteUrl, setNewSiteUrl] = useState('');
  const [newSiteDesc, setNewSiteDesc] = useState('');
  const [newSiteCat, setNewSiteCat] = useState<'AI' | 'Dev' | 'Design' | 'Productivity' | 'Education' | 'Tools' | 'Data'>('Tools');

  const toggleFavorite = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = favorites.includes(id)
      ? favorites.filter((f) => f !== id)
      : [...favorites, id];
    setFavorites(updated);
    localStorage.setItem('NEXUSHUB_FAVORITE_SITES', JSON.stringify(updated));
  };

  const handleAddCustomSite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSiteName.trim() || !newSiteUrl.trim()) return;
    let urlFormatted = newSiteUrl.trim();
    if (!urlFormatted.startsWith('http://') && !urlFormatted.startsWith('https://')) {
      urlFormatted = 'https://' + urlFormatted;
    }
    const newSite: UsefulWebsite = {
      id: `custom-${Date.now()}`,
      name: newSiteName.trim(),
      url: urlFormatted,
      category: newSiteCat,
      description: newSiteDesc.trim() || 'موقع مضاف بواسطة المستخدم.',
      icon: '🌐',
      badge: 'Custom',
      tags: ['Custom', newSiteCat],
    };
    const updated = [newSite, ...customSites];
    setCustomSites(updated);
    localStorage.setItem('NEXUSHUB_CUSTOM_SITES', JSON.stringify(updated));
    setNewSiteName('');
    setNewSiteUrl('');
    setNewSiteDesc('');
    setIsAddModalOpen(false);
  };

  const handleDeleteCustomSite = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = customSites.filter((s) => s.id !== id);
    setCustomSites(updated);
    localStorage.setItem('NEXUSHUB_CUSTOM_SITES', JSON.stringify(updated));
  };

  const allWebsites = useMemo(() => [...customSites, ...USEFUL_WEBSITES], [customSites]);

  const filteredWebsites = useMemo(() => {
    return allWebsites.filter((site) => {
      if (selectedCategory === 'favorites' && !favorites.includes(site.id)) return false;
      if (selectedCategory !== 'all' && selectedCategory !== 'favorites' && site.category !== selectedCategory) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          site.name.toLowerCase().includes(q) ||
          site.description.toLowerCase().includes(q) ||
          site.tags.some((t) => t.toLowerCase().includes(q)) ||
          site.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [allWebsites, selectedCategory, searchQuery, favorites]);

  const apiCategories = useMemo(() => {
    return Array.from(new Set(PUBLIC_APIS.map((a) => a.category))).sort();
  }, []);

  const filteredApis = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return PUBLIC_APIS.filter((api) => {
      if (apiCategory !== 'all' && api.category !== apiCategory) return false;
      if (onlyNoAuth && api.auth.toLowerCase() !== 'no') return false;
      if (q) {
        return (
          api.name.toLowerCase().includes(q) ||
          api.desc.toLowerCase().includes(q) ||
          api.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [apiCategory, onlyNoAuth, searchQuery]);

  return (
    <div
      className={`flex-1 h-full overflow-y-auto p-3 md:p-6 space-y-5 relative z-10 ${
        isDark ? 'bg-transparent text-zinc-100' : 'bg-transparent text-slate-900'
      }`}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      <div className="max-w-6xl mx-auto space-y-4">
        {/* Top Switcher Tabs: Websites vs 2500+ Public APIs */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div className="flex items-center gap-2 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08] w-fit">
            <button
              onClick={() => setHubTab('websites')}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-2 transition cursor-pointer ${
                hubTab === 'websites'
                  ? 'bg-white/[0.12] text-white shadow-xs'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Globe size={14} className="text-sky-400" />
              <span>المواقع المفيدة ({allWebsites.length})</span>
            </button>
            <button
              onClick={() => setHubTab('apis')}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-2 transition cursor-pointer ${
                hubTab === 'apis'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 shadow-xs'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Zap size={14} className="text-emerald-400" />
              <span>مستودع Public APIs ({PUBLIC_APIS.length.toLocaleString()} API)</span>
            </button>
          </div>

          {hubTab === 'websites' && (
            <button
              onClick={() => setIsAddModalOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-medium text-white flex items-center gap-1.5 transition cursor-pointer w-fit"
            >
              <Plus className="w-4 h-4 text-sky-400" />
              <span>إضافة موقع جديد</span>
            </button>
          )}
        </div>

        {/* Search Bar */}
        <div className="flex flex-col md:flex-row gap-3 items-center justify-between">
          <div className="relative w-full md:w-96">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
            <input
              type="text"
              placeholder={
                hubTab === 'websites'
                  ? 'ابحث عن أداة أو موقع...'
                  : `ابحث في ${PUBLIC_APIS.length} API بالاسم أو التخصص (weather, crypto, ai)...`
              }
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setApiLimit(60);
              }}
              className="w-full border border-white/[0.12] bg-[#16181d]/80 rounded-xl pl-10 pr-8 py-2 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-white/[0.25]"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {hubTab === 'websites' ? (
            <div className="flex items-center gap-1 bg-white/[0.04] border border-white/[0.08] p-1 rounded-xl">
              <button
                onClick={() => setViewMode('grid')}
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  viewMode === 'grid' ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setViewMode('list')}
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  viewMode === 'list' ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={apiCategory}
                onChange={(e) => {
                  setApiCategory(e.target.value);
                  setApiLimit(60);
                }}
                className="bg-[#181a20] border border-white/[0.12] text-zinc-200 text-xs rounded-xl px-3 py-2 outline-none cursor-pointer"
              >
                <option value="all">كل التخصصات ({apiCategories.length})</option>
                {apiCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>

              <button
                onClick={() => setOnlyNoAuth(!onlyNoAuth)}
                className={`px-3 py-2 rounded-xl text-xs border transition cursor-pointer flex items-center gap-1.5 ${
                  onlyNoAuth
                    ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300 font-medium'
                    : 'bg-white/[0.04] border-white/[0.1] text-zinc-400 hover:text-white'
                }`}
              >
                <ShieldCheck size={13} />
                <span>بدون مفتاح (No Auth)</span>
              </button>
            </div>
          )}
        </div>

        {/* TAB 1: WEBSITES */}
        {hubTab === 'websites' && (
          <>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                onClick={() => setSelectedCategory('favorites')}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium shrink-0 flex items-center gap-1.5 transition cursor-pointer ${
                  selectedCategory === 'favorites'
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                    : 'bg-white/[0.04] text-zinc-400 border border-white/[0.08] hover:text-white'
                }`}
              >
                <Star className="w-3.5 h-3.5" />
                <span>المفضلة ({favorites.length})</span>
              </button>
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium shrink-0 flex items-center gap-1.5 transition cursor-pointer ${
                    selectedCategory === cat.id
                      ? 'bg-white/[0.12] text-white border border-white/[0.2]'
                      : 'bg-white/[0.04] text-zinc-400 border border-white/[0.08] hover:text-white'
                  }`}
                >
                  <span>{cat.icon}</span>
                  <span>{cat.name}</span>
                </button>
              ))}
            </div>

            <div className={viewMode === 'grid' ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5' : 'flex flex-col gap-2.5'}>
              {filteredWebsites.map((site) => {
                const isFav = favorites.includes(site.id);
                const isCustom = site.id.startsWith('custom-');
                return (
                  <div
                    key={site.id}
                    onClick={(e) => openExternalUrl(site.url, e)}
                    className="group rounded-2xl border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.06] hover:border-white/[0.16] p-4 transition-all cursor-pointer flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 mb-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center text-lg shrink-0">
                            {site.icon}
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold text-zinc-100 truncate">{site.name}</h3>
                            <span className="text-[10px] font-mono text-zinc-400">{site.category}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={(e) => toggleFavorite(site.id, e)}
                            className={`p-1.5 rounded-lg transition cursor-pointer ${
                              isFav ? 'text-amber-400 bg-amber-400/10' : 'text-zinc-500 hover:text-amber-300'
                            }`}
                          >
                            <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-400' : ''}`} />
                          </button>
                          {isCustom && (
                            <button
                              onClick={(e) => handleDeleteCustomSite(site.id, e)}
                              className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2 mb-3">{site.description}</p>
                    </div>

                    <div className="flex items-center justify-between pt-2.5 border-t border-white/[0.06]">
                      <span className="text-[10.5px] font-mono text-zinc-500 truncate max-w-[140px]" dir="ltr">
                        {site.url.replace(/^https?:\/\/(www\.)?/, '')}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={(e) => copySiteUrl(site.url, site.id, e)}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
                          title="نسخ الرابط"
                        >
                          {copiedSiteId === site.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          onClick={(e) => openExternalUrl(site.url, e)}
                          className="px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.16] border border-white/[0.1] text-xs text-zinc-100 flex items-center gap-1 transition cursor-pointer"
                        >
                          <span>فتح</span>
                          <ExternalLink className="w-3 h-3 text-sky-400" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* TAB 2: 2,500+ GITHUB PUBLIC APIS */}
        {hubTab === 'apis' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>عرض {Math.min(apiLimit, filteredApis.length)} من أصل <b className="text-zinc-200">{filteredApis.length.toLocaleString()}</b> API مجاني متاح</span>
              <span className="font-mono text-[11px] text-zinc-500">Source: github.com/public-apis/public-apis</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredApis.slice(0, apiLimit).map((api, idx) => {
                const isNoAuth = api.auth.toLowerCase() === 'no';
                const uid = `api-${idx}-${api.name}`;
                return (
                  <div
                    key={uid}
                    onClick={(e) => openExternalUrl(api.url, e)}
                    className="rounded-xl border border-white/[0.08] bg-white/[0.025] hover:bg-white/[0.06] hover:border-white/[0.16] p-3.5 transition-all cursor-pointer flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 mb-1.5">
                        <h3 className="text-sm font-semibold text-zinc-100 truncate">{api.name}</h3>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-mono shrink-0 flex items-center gap-1 ${
                            isNoAuth
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25'
                              : 'bg-amber-500/15 text-amber-300 border border-amber-500/25'
                          }`}
                        >
                          {!isNoAuth && <Lock size={9} />}
                          {isNoAuth ? 'No Auth' : api.auth}
                        </span>
                      </div>
                      <div className="text-[10.5px] text-sky-400/90 font-mono mb-1.5">{api.category}</div>
                      <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2 mb-3" dir="auto">
                        {api.desc}
                      </p>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] gap-1.5">
                      {onUsePromptInChat && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onUsePromptInChat(`اكتب لي مثال كود Python احترافي يستخدم هذا الـ API المجاني:\n- Name: ${api.name}\n- Docs URL: ${api.url}\n- Description: ${api.desc}\n- Auth: ${api.auth}`);
                          }}
                          className="px-2 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/25 text-[11px] text-sky-300 font-medium transition cursor-pointer"
                        >
                          ⚡ استخدم بالشات
                        </button>
                      )}
                      <div className="flex items-center gap-1 mr-auto">
                        <button
                          onClick={(e) => copySiteUrl(api.url, uid, e)}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
                          title="نسخ الرابط"
                        >
                          {copiedSiteId === uid ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          onClick={(e) => openExternalUrl(api.url, e)}
                          className="px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.16] border border-white/[0.1] text-[11px] text-zinc-100 flex items-center gap-1 transition cursor-pointer"
                        >
                          <span>فتح</span>
                          <ExternalLink className="w-3 h-3 text-sky-400" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {filteredApis.length > apiLimit && (
              <div className="flex justify-center pt-2">
                <button
                  onClick={() => setApiLimit((prev) => prev + 60)}
                  className="px-5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-xs font-medium text-white transition cursor-pointer"
                >
                  عرض المزيد ({filteredApis.length - apiLimit} متبقية)
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add Custom Website Modal */}
      {isAddModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setIsAddModalOpen(false)}
        >
          <div
            className="w-full max-w-md glass-panel rounded-2xl p-6 space-y-4 border border-white/[0.12]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
              <h3 className="text-base font-bold text-white">إضافة موقع أو أداة جديدة</h3>
              <button onClick={() => setIsAddModalOpen(false)} className="text-zinc-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddCustomSite} className="space-y-3">
              <input
                type="text"
                required
                placeholder="اسم الموقع (مثال: Notion)"
                value={newSiteName}
                onChange={(e) => setNewSiteName(e.target.value)}
                className="w-full rounded-xl px-3.5 py-2 text-xs bg-black/50 border border-white/[0.12] text-zinc-100 outline-none"
              />
              <input
                type="text"
                required
                placeholder="الرابط (https://...)"
                value={newSiteUrl}
                onChange={(e) => setNewSiteUrl(e.target.value)}
                className="w-full rounded-xl px-3.5 py-2 text-xs bg-black/50 border border-white/[0.12] text-zinc-100 outline-none"
                dir="ltr"
              />
              <select
                value={newSiteCat}
                onChange={(e) => setNewSiteCat(e.target.value as any)}
                className="w-full rounded-xl px-3.5 py-2 text-xs bg-[#16181d] border border-white/[0.12] text-zinc-100 outline-none"
              >
                {CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <textarea
                placeholder="وصف مختصر..."
                value={newSiteDesc}
                onChange={(e) => setNewSiteDesc(e.target.value)}
                rows={2}
                className="w-full rounded-xl px-3.5 py-2 text-xs bg-black/50 border border-white/[0.12] text-zinc-100 outline-none resize-none"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs bg-white/[0.06] text-zinc-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl text-xs bg-[#3b82f6] hover:bg-[#2563eb] text-white font-semibold cursor-pointer"
                >
                  حفظ الموقع
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
