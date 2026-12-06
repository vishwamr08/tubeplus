import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Send, Sparkles, X } from 'lucide-react';
import { api } from '../api/client';
import type { VideoItem } from '../types';
import { formatDuration, getSourceLabel, resolveMediaUrl } from '../utils/format';

interface AIDiscoveryModalProps {
  open: boolean;
  onClose: () => void;
}

interface ChatEntry {
  role: 'user' | 'assistant';
  text: string;
  videos?: VideoItem[];
  suggestedQuery?: string;
}

export function AIDiscoveryModal({ open, onClose }: AIDiscoveryModalProps) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatEntry[]>([
    {
      role: 'assistant',
      text: 'Ask me to find tutorials, documentaries, open-source talks, or music across authorized sources. I only recommend real retrieved videos.',
    },
  ]);

  if (!open) return null;

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || loading) return;
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', text: prompt }]);
    setLoading(true);
    try {
      const res = await api.aiAssistant(prompt);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.reply,
          videos: res.videos,
          suggestedQuery: res.suggestedQuery,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: 'Could not reach the AI discovery service right now. Try searching directly in the search bar.' },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
      <div className="w-full max-w-2xl h-[90dvh] sm:h-[80dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-2xl overflow-hidden pb-safe">
        <div className="px-4 sm:px-5 py-3 border-b border-[#e5e5e5] dark:border-[#3f3f3f] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-blue-500" />
            <div>
              <h2 className="font-bold text-base">TubePlus AI Discovery Assistant</h2>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Powered by Groq AI • Strictly grounded in verified video records
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
          {messages.map((m, idx) => (
            <div key={idx} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap ${
                  m.role === 'user'
                    ? 'bg-[#065fd4] text-white'
                    : 'bg-[#f2f2f2] dark:bg-[#2f2f2f] text-[#0f0f0f] dark:text-[#f1f1f1]'
                }`}
              >
                {m.text}
                {m.suggestedQuery && (
                  <div className="mt-2">
                    <Link
                      to={`/search?q=${encodeURIComponent(m.suggestedQuery)}`}
                      onClick={onClose}
                      className="inline-block text-xs text-blue-500 dark:text-blue-400 hover:underline"
                    >
                      Search "{m.suggestedQuery}" →
                    </Link>
                  </div>
                )}
              </div>

              {m.videos && m.videos.length > 0 && (
                <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
                  {m.videos.map((v) => (
                    <Link
                      key={v.id}
                      to={`/watch/${encodeURIComponent(v.id)}`}
                      onClick={onClose}
                      className="flex gap-2.5 p-2 rounded-xl border border-[#e5e5e5] dark:border-[#3f3f3f] hover:bg-[#f9f9f9] dark:hover:bg-[#2c2c2c] transition-colors"
                    >
                      <div className="relative w-28 aspect-video rounded-lg overflow-hidden bg-black shrink-0">
                        <img src={resolveMediaUrl(v.thumbnailUrl)} alt={v.title} className="w-full h-full object-cover" />
                        <span className="absolute bottom-1 right-1 px-1 rounded text-[10px] bg-black/85 text-white">
                          {formatDuration(v.durationSeconds)}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium line-clamp-2">{v.title}</div>
                        <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] mt-1 truncate">
                          {v.channelName} • {getSourceLabel(v.sourceType)}
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          ))}
          {loading && (
            <div className="text-xs text-[#606060] dark:text-[#aaaaaa] px-2">Searching and ranking real videos...</div>
          )}
        </div>

        <form onSubmit={sendMessage} className="p-3 border-t border-[#e5e5e5] dark:border-[#3f3f3f] flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="e.g. Find beginner-friendly C programming tutorials..."
            className="flex-1 px-4 py-2.5 rounded-full border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-sm outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="p-2.5 rounded-full bg-[#065fd4] text-white hover:bg-[#0553ba] disabled:opacity-50"
            aria-label="Send message"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
