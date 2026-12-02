"use client";

import { useState } from "react";
import { Link, Loader2, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import ScoreResult from "./ScoreResult";
import EmptyState from "./EmptyState";
import LoadingPipeline from "./LoadingPipeline";
import SkeletonResult from "./SkeletonResult";

const PIPELINE_STEPS = [
  "Memvalidasi alamat URL & keamanan jaringan...",
  "Menganalisis struktur domain, homoglyph & spoofing...",
  "Memeriksa umur domain (RDAP) & reputasi keamanan...",
  "Memindai konten halaman & validasi AI...",
  "Menyiapkan laporan investigasi...",
];

const QUICK_SAMPLES = [
  {
    label: "Aman: bca.co.id",
    url: "https://www.bca.co.id",
    tone: "emerald",
  },
  {
    label: "Spoofing: bri.co.id.klaim-hadiah.xyz",
    url: "https://bri.co.id.klaim-hadiah.xyz",
    tone: "rose",
  },
  {
    label: "Typosquatting: tokoped1a-promo.my.id",
    url: "https://tokoped1a-promo.my.id",
    tone: "amber",
  },
] as const;

export default function UrlChecker() {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{
    score: number;
    label: string;
    analysis?: string;
    details: string[];
    urlDetails?: string[];
    contentDetails?: string[];
    isMock?: boolean;
    extractedFeatures?: Record<string, unknown>;
  } | null>(null);
  const [error, setError] = useState("");
  const [pipelineFinished, setPipelineFinished] = useState(false);

  const runAnalysis = async (targetUrl: string) => {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setError("Masukkan URL terlebih dahulu.");
      return;
    }

    setError("");
    setPipelineFinished(false);
    setLoading(true);
    setResult(null);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);

    try {
      let res: Response;
      try {
        res = await fetch("/api/analyze/url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: trimmed }),
          signal: controller.signal,
        });
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          throw new Error(
            "Koneksi timeout. Server membutuhkan waktu terlalu lama untuk merespons. Silakan coba lagi."
          );
        }
        throw new Error(
          "Tidak dapat terhubung ke server. Periksa koneksi internet Anda lalu coba lagi."
        );
      } finally {
        clearTimeout(timeoutId);
      }

      let data;
      try {
        data = await res.json();
      } catch {
        throw new Error(
          "Respons server tidak valid. Silakan coba beberapa saat lagi."
        );
      }

      if (res.status === 429) {
        throw new Error(
          data.error ||
            "Batas permintaan tercapai (terlalu banyak pengecekan). Mohon tunggu 1 menit sebelum mencoba lagi."
        );
      }

      if (!res.ok) {
        throw new Error(data.error || "Gagal menganalisis URL.");
      }

      setResult(data);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat menganalisis URL.";
      setError(msg);
      setPipelineFinished(true);
    } finally {
      setLoading(false);
    }
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    await runAnalysis(url);
  };

  const handleQuickSample = async (sampleUrl: string) => {
    if (loading) return;
    setUrl(sampleUrl);
    await runAnalysis(sampleUrl);
  };

  return (
    <div className="h-full min-h-[400px] flex flex-col">
      <div className="flex-grow">
        <div className="mb-6">
          <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2 transition-colors duration-300">
            URL Checker
          </h3>
          <p className="text-slate-600 dark:text-gray-400 text-sm transition-colors duration-300">
            Periksa keamanan tautan dari phishing, typosquatting, homoglyph, subdomain spoofing, dan situs penipuan.
          </p>
        </div>

        <form onSubmit={handleAnalyze} className="space-y-4">
          <div>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Link className="h-5 w-5 text-slate-500 dark:text-gray-500 transition-colors duration-300" />
              </div>
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                aria-label="Alamat URL yang ingin diperiksa"
                className="block w-full pl-10 pr-3 py-3 border border-slate-300 dark:border-glass-border rounded-xl bg-white dark:bg-black/30 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-cyber-green focus:border-transparent transition-all duration-300 text-sm sm:text-base"
                placeholder="Contoh: https://bit.ly/undian-berhadiah"
              />
            </div>

            {/* Quick Sample Buttons */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-gray-400">
                <Sparkles className="w-3.5 h-3.5 text-cyber-green" /> Contoh uji cepat:
              </span>
              {QUICK_SAMPLES.map((sample) => (
                <button
                  key={sample.url}
                  type="button"
                  disabled={loading}
                  onClick={() => handleQuickSample(sample.url)}
                  className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100/80 dark:bg-white/5 text-slate-700 dark:text-slate-300 hover:border-cyber-green/50 hover:text-slate-900 dark:hover:text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed break-all text-left"
                >
                  {sample.label}
                </button>
              ))}
            </div>

            {error && (
              <p
                role="alert"
                className="mt-3 text-sm text-cyber-red bg-rose-500/10 border border-rose-500/20 py-2 px-3 rounded-lg"
              >
                {error}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading || !url.trim()}
            className="w-full sm:w-auto px-6 py-3 bg-cyber-green text-cyber-dark font-bold hover:bg-[#00ff66] shadow-[0_0_20px_rgba(0,230,92,0.2)] hover:shadow-[0_0_35px_rgba(0,230,92,0.5)] rounded-xl transition-all duration-300 flex justify-center items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:shadow-[0_0_20px_rgba(0,230,92,0.2)] group"
          >
            {loading || (result && !pipelineFinished) ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin text-cyber-dark" />
                <span className="text-cyber-dark transition-colors duration-300">
                  Menganalisis...
                </span>
              </>
            ) : (
              <span className="text-cyber-dark transition-colors">
                Periksa URL
              </span>
            )}
          </button>
        </form>

        <AnimatePresence mode="wait">
          {loading || (result && !pipelineFinished) ? (
            <motion.div
              key="loading-state"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.3 }}
            >
              <LoadingPipeline
                steps={PIPELINE_STEPS}
                isComplete={!loading && !!result}
                onFinish={() => setPipelineFinished(true)}
              />
              <SkeletonResult />
            </motion.div>
          ) : result && pipelineFinished ? (
            <motion.div
              key="result-state"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
            >
              <ScoreResult
                score={result.score}
                category={result.label}
                analysis={result.analysis}
                details={result.details}
                urlDetails={result.urlDetails}
                contentDetails={result.contentDetails}
                isMock={result.isMock}
                extractedFeatures={result.extractedFeatures}
              />
            </motion.div>
          ) : !loading && !result && !error ? (
            <motion.div
              key="empty-state"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <EmptyState
                icon={<Link className="w-8 h-8" />}
                title="Mulai Investigasi URL"
                description="Masukkan alamat website atau pilih salah satu contoh uji cepat di atas untuk mendeteksi potensi phishing dan typosquatting."
              />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
}
