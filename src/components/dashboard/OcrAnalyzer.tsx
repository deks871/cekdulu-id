"use client";

import { useState, useRef } from "react";
import {
  Upload,
  Loader2,
  FileImage,
  X,
  ChevronDown,
  ChevronUp,
  ScanEye,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import ScoreResult from "./ScoreResult";
import LoadingPipeline from "./LoadingPipeline";
import SkeletonResult from "./SkeletonResult";

const PIPELINE_STEPS = [
  "Memproses & mengompresi gambar...",
  "Mengekstrak teks dari screenshot (OCR)...",
  "Memeriksa forensik visual & keaslian gambar...",
  "Menganalisis pola penipuan & menghitung risiko...",
  "Menyiapkan laporan investigasi...",
];

const MAX_COMPRESSED_BYTES = 800 * 1024; // ~800KB

async function compressImageToBase64(
  file: File,
  maxBytes = MAX_COMPRESSED_BYTES
): Promise<{ imageBase64: string; mimeType: string } | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const MAX_DIM = 1280;
        let { width, height } = img;
        if (width > MAX_DIM || height > MAX_DIM) {
          const ratio = Math.min(MAX_DIM / width, MAX_DIM / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(null);
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);

        const qualities = [0.82, 0.68, 0.52, 0.38];
        let bestDataUrl = "";
        for (const q of qualities) {
          const dataUrl = canvas.toDataURL("image/jpeg", q);
          const base64Part = dataUrl.split(",")[1] || "";
          const approxBytes = Math.ceil((base64Part.length * 3) / 4);
          bestDataUrl = base64Part;
          if (approxBytes <= maxBytes) break;
        }

        URL.revokeObjectURL(objectUrl);
        resolve(
          bestDataUrl
            ? { imageBase64: bestDataUrl, mimeType: "image/jpeg" }
            : null
        );
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(null);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };

    img.src = objectUrl;
  });
}

interface VisualForensicsData {
  isReceiptOrTransfer: boolean;
  tamperingDetected: boolean;
  findings: string[];
}

interface OcrResultState {
  score: number;
  category: string;
  analysis?: string;
  details?: string[];
  isMock?: boolean;
  imageCount: number;
  source?: string;
  visualForensics?: VisualForensicsData | null;
  debug?: {
    layer1Score?: number;
    layer2Score?: number;
    baseScore?: number;
    aiScore?: number;
    scoreDiff?: number;
    multimodalUsed?: boolean;
    textLength?: number;
    normalizedText?: string;
    categoryDetails?: Record<
      string,
      {
        detected: boolean;
        cappedScore: number;
        rawScore: number;
        matchedPatterns?: string[];
        failedPatterns?: string[];
      }
    >;
    combosBonuses?: Array<{ id: string; reason: string; bonus: number }>;
  };
}

export default function OcrAnalyzer() {
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<OcrResultState | null>(null);
  const [error, setError] = useState("");
  const [extractedText, setExtractedText] = useState("");
  const [isTextExpanded, setIsTextExpanded] = useState(false);
  const [pipelineFinished, setPipelineFinished] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB
  const MAX_FILES = 5;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    if (selectedFiles.length === 0) return;

    if (files.length + selectedFiles.length > MAX_FILES) {
      setError(`Maksimal ${MAX_FILES} gambar yang dapat diunggah.`);
      return;
    }

    const validFiles: File[] = [];
    const validPreviews: string[] = [];
    let hasError = false;

    selectedFiles.forEach((file) => {
      if (file.size > MAX_FILE_SIZE) {
        setError(`Ukuran file ${file.name} terlalu besar (Maksimal 5MB)`);
        hasError = true;
      } else if (!file.type.startsWith("image/")) {
        setError(
          `Format file ${file.name} tidak didukung. Harap unggah gambar (JPG/PNG/WebP).`
        );
        hasError = true;
      } else {
        validFiles.push(file);
        validPreviews.push(URL.createObjectURL(file));
      }
    });

    if (hasError) return;

    setError("");
    setPipelineFinished(false);
    setResult(null);
    setExtractedText("");
    setFiles((prev) => [...prev, ...validFiles]);
    setPreviews((prev) => [...prev, ...validPreviews]);

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
    setPreviews((prev) => prev.filter((_, i) => i !== index));
    setPipelineFinished(false);
    setResult(null);
    setExtractedText("");
  };

  const handleAnalyze = async () => {
    if (files.length === 0 || previews.length === 0) return;

    setLoading(true);
    setError("");
    setPipelineFinished(false);
    setResult(null);
    setExtractedText("");
    setIsTextExpanded(false);

    try {
      // 1. Compress primary image lightly on client (max ~800KB) for multimodal forensics
      const compressedPrimary = await compressImageToBase64(files[0]);

      // 2. Lazy load tesseract.js & extract text across uploaded screenshots
      const Tesseract = (await import("tesseract.js")).default;
      let combinedText = "";

      for (let i = 0; i < previews.length; i++) {
        const ocrResult = await Tesseract.recognize(previews[i], "ind+eng", {
          logger: () => {},
        });

        const text = ocrResult.data.text;
        if (text && text.trim().length > 0) {
          combinedText += `\n\n--- Gambar ${i + 1} ---\n\n${text}`;
        }
      }

      const trimmedText = combinedText.trim();
      if (trimmedText.length < 5 && !compressedPrimary) {
        throw new Error(
          "Tidak dapat menemukan teks yang jelas pada gambar-gambar yang diunggah."
        );
      }

      setExtractedText(trimmedText);

      // 3. Send OCR text + compressed primary image to Multimodal OCR Forensics API
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 25000);

      let res: Response;
      try {
        res = await fetch("/api/analyze/ocr", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: trimmedText.substring(0, 10000),
            imageBase64: compressedPrimary?.imageBase64,
            mimeType: compressedPrimary?.mimeType,
          }),
          signal: controller.signal,
        });
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          throw new Error(
            "Koneksi timeout. Server membutuhkan waktu terlalu lama untuk merespons."
          );
        }
        throw err;
      } finally {
        clearTimeout(timeoutId);
      }

      let data;
      try {
        data = await res.json();
      } catch {
        throw new Error(
          "Format respons tidak valid dari server. Coba lagi beberapa saat."
        );
      }

      if (!res.ok) {
        throw new Error(data.error || "Gagal menganalisis gambar");
      }

      await new Promise((resolve) => setTimeout(resolve, 400));

      setResult({
        ...data,
        imageCount: files.length,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Terjadi kesalahan saat menganalisis gambar.";
      setError(msg);
      setPipelineFinished(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <div className="mb-6">
        <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2 transition-colors duration-300">
          OCR &amp; Multimodal Image Forensics
        </h3>
        <p className="text-slate-600 dark:text-gray-400 text-sm transition-colors duration-300">
          Unggah hingga 5 screenshot percakapan atau bukti transfer. Sistem akan membaca teks (OCR) sekaligus memeriksa kejanggalan visual atau indikasi editan struk.
        </p>
      </div>

      <div className="space-y-6">
        {previews.length === 0 ? (
          <div
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-slate-300 dark:border-glass-border hover:border-cyber-green/50 rounded-xl p-12 text-center cursor-pointer transition-colors bg-slate-50 dark:bg-black/20 group duration-300"
          >
            <Upload className="w-12 h-12 text-slate-500 dark:text-gray-500 group-hover:text-cyber-green mx-auto mb-4 transition-colors" />
            <p className="text-slate-900 dark:text-white font-medium mb-1 transition-colors duration-300">
              Mulai Investigasi Screenshot &amp; Bukti Transfer
            </p>
            <p className="text-sm text-slate-500 dark:text-gray-500 transition-colors duration-300">
              Unggah screenshot chat, foto struk transfer, atau bukti pembayaran. (Maks 5 gambar, 5MB/gambar)
            </p>
          </div>
        ) : (
          <div className="bg-white dark:bg-black/30 border border-slate-200 dark:border-glass-border rounded-xl p-6 flex flex-col items-center transition-colors duration-300">
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 w-full mb-6">
              {previews.map((preview, index) => (
                <div
                  key={index}
                  className="relative group rounded-lg overflow-hidden border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/50 aspect-[3/4]"
                >
                  <img
                    src={preview}
                    alt={`Preview ${index + 1}`}
                    className="w-full h-full object-cover"
                  />
                  <button
                    onClick={() => removeFile(index)}
                    disabled={loading}
                    className="absolute top-2 right-2 p-1.5 bg-slate-800/60 dark:bg-black/60 hover:bg-rose-500 text-white rounded-full transition-colors disabled:opacity-50"
                  >
                    <X className="w-4 h-4" />
                  </button>
                  <div className="absolute bottom-0 left-0 right-0 bg-slate-800/60 dark:bg-black/60 p-1 text-center text-xs text-white dark:text-slate-300 backdrop-blur-sm">
                    {index === 0 ? "Gambar 1 (Forensik)" : `Gambar ${index + 1}`}
                  </div>
                </div>
              ))}

              {previews.length < MAX_FILES && !loading && (
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-cyber-green/50 flex flex-col items-center justify-center cursor-pointer transition-colors aspect-[3/4] bg-slate-50 dark:bg-slate-800/30 group"
                >
                  <Upload className="w-6 h-6 text-slate-500 dark:text-slate-500 group-hover:text-cyber-green mb-2" />
                  <span className="text-xs text-slate-500 dark:text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-300">
                    Tambah
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap justify-center gap-3 sm:gap-4 w-full sm:w-auto">
              <button
                onClick={() => {
                  setFiles([]);
                  setPreviews([]);
                  setPipelineFinished(false);
                  setResult(null);
                  setExtractedText("");
                }}
                className="px-4 py-2 text-sm text-slate-500 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                disabled={loading}
              >
                Hapus Semua
              </button>
              <button
                onClick={handleAnalyze}
                disabled={loading}
                className="px-6 py-2 bg-cyber-green text-cyber-dark font-bold hover:bg-[#00ff66] shadow-[0_0_20px_rgba(0,230,92,0.2)] hover:shadow-[0_0_35px_rgba(0,230,92,0.5)] rounded-lg transition-all duration-300 flex justify-center items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:shadow-[0_0_20px_rgba(0,230,92,0.2)] group"
              >
                {loading || (result && !pipelineFinished) ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-cyber-dark" />{" "}
                    <span className="text-cyber-dark text-xs font-bold">
                      Menganalisis...
                    </span>
                  </>
                ) : (
                  <>
                    <FileImage className="w-4 h-4 text-cyber-dark transition-colors" />{" "}
                    <span className="text-cyber-dark transition-colors">
                      Mulai Investigasi
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFileChange}
          accept="image/jpeg, image/png, image/webp"
          multiple
          className="hidden"
        />

        {error && (
          <p className="text-sm text-cyber-red text-center bg-rose-500/10 border border-rose-500/20 py-2 px-4 rounded-lg">
            {error}
          </p>
        )}
      </div>

      <div className="mt-8">
        {loading || (result && !pipelineFinished) ? (
          <div key="loading-state">
            <LoadingPipeline
              steps={PIPELINE_STEPS}
              isComplete={!loading && !!result}
              onFinish={() => setPipelineFinished(true)}
            />
            <SkeletonResult />
          </div>
        ) : result && pipelineFinished ? (
          <div key="result-state" className="mt-8 space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-500 dark:text-neutral-400 px-2 transition-colors duration-300">
              <div className="w-1.5 h-1.5 rounded-full bg-cyber-green"></div>
              <span>{result.imageCount} screenshot dianalisis</span>
              <span className="text-neutral-500 dark:text-neutral-600">•</span>
              <span>
                {result.details?.length || 0} indikator temuan terdeteksi
              </span>
              {result.visualForensics && (
                <>
                  <span className="text-neutral-500 dark:text-neutral-600">•</span>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-cyber-green">
                    <ScanEye className="w-3.5 h-3.5" /> Multimodal Forensics Aktif
                  </span>
                </>
              )}
            </div>

            {result.visualForensics && (
              <div
                className={`rounded-xl border p-5 transition-colors duration-300 ${
                  result.visualForensics.tamperingDetected
                    ? "bg-rose-500/10 border-rose-500/30"
                    : "bg-emerald-500/10 border-emerald-500/30"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-3">
                  <div className="flex items-center gap-2">
                    {result.visualForensics.tamperingDetected ? (
                      <ShieldAlert className="w-5 h-5 text-rose-500 shrink-0" />
                    ) : (
                      <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" />
                    )}
                    <h4 className="text-sm font-bold uppercase tracking-wider text-slate-900 dark:text-white">
                      Forensik Visual &amp; Keaslian Gambar
                    </h4>
                  </div>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border uppercase tracking-wider ${
                      result.visualForensics.tamperingDetected
                        ? "bg-rose-500/20 text-rose-600 dark:text-rose-400 border-rose-500/40"
                        : "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/40"
                    }`}
                  >
                    {result.visualForensics.tamperingDetected
                      ? "Indikasi Editan / Manipulasi"
                      : result.visualForensics.isReceiptOrTransfer
                      ? "Struk Tampak Wajar"
                      : "Visual Normal"}
                  </span>
                </div>

                {result.visualForensics.findings.length > 0 && (
                  <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-300 list-disc pl-5">
                    {result.visualForensics.findings.map((finding, idx) => (
                      <li key={idx}>{finding}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <ScoreResult
              score={result.score}
              category={result.category}
              analysis={result.analysis}
              details={result.details}
              isMock={result.isMock}
            />

            {extractedText && (
              <div className="border border-neutral-200 dark:border-[rgba(16,185,129,0.2)] rounded-xl overflow-hidden bg-white dark:bg-[#05080d] mt-4 transition-all duration-300">
                <button
                  onClick={() => setIsTextExpanded(!isTextExpanded)}
                  className="w-full px-5 py-4 flex items-center justify-between text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-[#080d14] transition-colors"
                >
                  <span className="text-sm font-semibold uppercase tracking-wider">
                    Lihat Teks yang Diekstrak (OCR)
                  </span>
                  {isTextExpanded ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>

                {isTextExpanded && (
                  <div className="px-5 py-4 border-t border-neutral-200 dark:border-[rgba(16,185,129,0.2)] bg-neutral-50 dark:bg-[#080d14] transition-colors duration-300">
                    <pre className="text-xs text-neutral-600 dark:text-neutral-400 whitespace-pre-wrap font-mono overflow-auto max-h-[400px] leading-relaxed custom-scrollbar transition-colors duration-300">
                      {extractedText}
                    </pre>
                  </div>
                )}
              </div>
            )}

            {/* DEBUG PANEL (Development Only) */}
            {process.env.NODE_ENV === "development" && result.debug && (
              <div className="border border-amber-200 dark:border-amber-900/50 rounded-xl overflow-hidden bg-amber-50 dark:bg-amber-900/10 mt-4 transition-all duration-300">
                <div className="px-5 py-3 border-b border-amber-200 dark:border-amber-900/50 bg-amber-100/50 dark:bg-amber-900/20 font-bold text-amber-800 dark:text-amber-500 text-sm">
                  Debug Panel: OCR &amp; Multimodal Scoring Pipeline
                </div>
                <div className="p-5 space-y-4 text-xs font-mono text-slate-700 dark:text-slate-300">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <div className="text-amber-600 dark:text-amber-500 font-bold mb-1">
                        Engine Breakdown
                      </div>
                      <div>Layer 1 (Regex): {result.debug.layer1Score ?? 0}</div>
                      <div>Layer 2 (Behavior): {result.debug.layer2Score ?? 0}</div>
                      <div>Base Score: {result.debug.baseScore ?? 0}</div>
                      <div>AI / Forensics Score: {result.debug.aiScore ?? 0}</div>
                      <div>
                        Multimodal Used:{" "}
                        {result.debug.multimodalUsed ? "Yes" : "No (Fallback)"}
                      </div>
                    </div>
                    <div>
                      <div className="text-amber-600 dark:text-amber-500 font-bold mb-1">
                        Final Calculation
                      </div>
                      <div>Total Score: {result.score}/100</div>
                      <div>Risk Category: {result.category}</div>
                      {typeof result.debug.textLength === "number" && (
                        <div>OCR Characters: {result.debug.textLength}</div>
                      )}
                      {result.debug.normalizedText && (
                        <div className="mt-2 text-[10px] bg-white/50 dark:bg-black/50 p-2 rounded border border-amber-200 dark:border-amber-900 overflow-auto max-h-20 break-words">
                          {result.debug.normalizedText}
                        </div>
                      )}
                    </div>
                  </div>

                  {result.debug.categoryDetails &&
                    Object.keys(result.debug.categoryDetails).length > 0 && (
                      <div>
                        <div className="text-amber-600 dark:text-amber-500 font-bold mb-2">
                          Category Scores
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {Object.entries(result.debug.categoryDetails).map(
                            ([cat, detail]) => (
                              <div
                                key={cat}
                                className={`p-2 rounded border ${
                                  detail.detected
                                    ? "border-amber-300 bg-amber-100/50 dark:border-amber-700/50 dark:bg-amber-800/30"
                                    : "border-slate-200 dark:border-slate-800/50 opacity-60"
                                }`}
                              >
                                <div className="font-bold">{cat}</div>
                                <div>
                                  Detected: {detail.detected ? "Yes" : "No"}
                                </div>
                                <div>
                                  Score: {detail.cappedScore} (Raw:{" "}
                                  {detail.rawScore})
                                </div>
                                {detail.matchedPatterns &&
                                  detail.matchedPatterns.length > 0 && (
                                    <div className="mt-1 text-[10px] text-amber-700 dark:text-amber-400 font-bold">
                                      Matches: {detail.matchedPatterns.join(", ")}
                                    </div>
                                  )}
                              </div>
                            )
                          )}
                        </div>
                      </div>
                    )}

                  {result.debug.combosBonuses &&
                    result.debug.combosBonuses.length > 0 && (
                      <div>
                        <div className="text-amber-600 dark:text-amber-500 font-bold mb-2">
                          Combo Bonuses
                        </div>
                        <ul className="list-disc pl-4 space-y-1">
                          {result.debug.combosBonuses.map((combo, i) => (
                            <li key={i}>
                              <span className="font-bold">+{combo.bonus}</span>:{" "}
                              {combo.reason} (Rule ID: {combo.id})
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
