"use client";

import { useState } from "react";
import { MessageSquare, Loader2 } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import ScoreResult from "./ScoreResult";
import EmptyState from "./EmptyState";
import LoadingPipeline from "./LoadingPipeline";
import SkeletonResult from "./SkeletonResult";

const PIPELINE_STEPS = [
  "Memproses percakapan...",
  "Mengidentifikasi pola komunikasi...",
  "Menganalisis indikasi penipuan...",
  "Menghitung tingkat risiko...",
  "Menyiapkan laporan investigasi..."
];

interface ChatAnalysisResponse {
  score: number;
  category?: string;
  analysis?: string;
  details?: string[];
  isMock?: boolean;
}

export default function ChatAnalyzer() {
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ChatAnalysisResponse | null>(null);
  const [error, setError] = useState("");
  const [pipelineFinished, setPipelineFinished] = useState(false);

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) {
      setError("Masukkan teks chat terlebih dahulu");
      return;
    }
    
    if (text.length > 2000) {
      setError("Teks terlalu panjang (Maksimal 2000 karakter)");
      return;
    }
    
    setError("");
    setPipelineFinished(false);
    setLoading(true);
    setResult(null);

    console.log("[CHAT] 🟢 Memulai request investigasi chat...");

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000); // 15 detik timeout

      let res;
      try {
        console.log("[CHAT] 📡 Mengirim payload ke API...");
        res = await fetch("/api/analyze/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
          signal: controller.signal
        });
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          throw new Error("Koneksi timeout. Server membutuhkan waktu terlalu lama untuk merespons.");
        }
        throw err;
      } finally {
        clearTimeout(timeoutId);
      }
      
      console.log(`[CHAT] 📥 Response diterima dari frontend. (Status: ${res.status})`);
      
      let data;
      try {
        data = await res.json();
      } catch {
        throw new Error("Format respons tidak valid dari server. Coba lagi beberapa saat.");
      }
      
      if (!res.ok) {
        throw new Error(data.error || "Gagal menganalisis chat");
      }
      
      console.log("[CHAT] ✅ Analisis scam selesai dan berhasil diproses.");
      
      setResult(data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Terjadi kesalahan saat menganalisis chat.";
      console.error("[CHAT] ❌ Error:", msg);
      setError(msg);
      setPipelineFinished(true); // Skip animation if error
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <div className="mb-6">
        <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2 transition-colors duration-300">Chat Analyzer</h3>
        <p className="text-slate-600 dark:text-gray-400 text-sm transition-colors duration-300">Salin atau tempel pesan WhatsApp atau SMS yang mencurigakan.</p>
      </div>
      
      <form onSubmit={handleAnalyze} className="space-y-4">
        <div>
          <div className="relative">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              className="block w-full p-4 border border-slate-200 dark:border-glass-border rounded-xl bg-white dark:bg-black/30 text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-cyber-green focus:border-transparent transition-all duration-300 resize-none"
              placeholder="Paste teks pesan di sini... (Contoh: Selamat nomor Anda memenangkan undian Rp 100 juta. Klik link berikut untuk klaim hadiah!)"
            />
          </div>
          <div className="flex justify-between mt-2">
            {error && <p className="text-sm text-cyber-red">{error}</p>}
            {!error && <span></span>}
            <span className={`text-xs transition-colors duration-300 ${text.length > 2000 ? 'text-cyber-red' : 'text-slate-500 dark:text-gray-500'}`}>
              {text.length}/2000
            </span>
          </div>
        </div>
        
        <button
          type="submit"
          disabled={loading || text.length === 0 || text.length > 2000}
          className="w-full sm:w-auto px-6 py-3 bg-cyber-green text-cyber-dark font-bold hover:bg-[#00ff66] shadow-[0_0_20px_rgba(0,230,92,0.2)] hover:shadow-[0_0_35px_rgba(0,230,92,0.5)] rounded-xl transition-all duration-300 flex justify-center items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:shadow-[0_0_20px_rgba(0,230,92,0.2)] group"
        >
          {loading || (result && !pipelineFinished) ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin text-cyber-dark" /> <span className="text-cyber-dark">Menganalisis...</span>
            </>
          ) : (
            <><MessageSquare className="w-5 h-5 text-cyber-dark transition-colors" /> <span className="text-cyber-dark transition-colors">Analisis Chat</span></>
          )}
        </button>
      </form>

      <AnimatePresence mode="wait">
        {loading || (result && !pipelineFinished) ? (
          <motion.div key="loading-state" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.3 }}>
            <LoadingPipeline 
              steps={PIPELINE_STEPS} 
              isComplete={!loading && !!result} 
              onFinish={() => setPipelineFinished(true)} 
            />
            <SkeletonResult />
          </motion.div>
        ) : result && pipelineFinished ? (
          <motion.div key="result-state" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <ScoreResult 
              score={result.score} 
              category={result.category}
              analysis={result.analysis} 
              isMock={result.isMock}
            />
          </motion.div>
        ) : !loading && !result && !error ? (
          <motion.div key="empty-state" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <EmptyState 
              icon={<MessageSquare className="w-8 h-8" />} 
              title="Mulai Investigasi Chat" 
              description="Tempel percakapan WhatsApp, SMS, atau Telegram untuk mendeteksi potensi penipuan atau rekayasa sosial." 
            />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
