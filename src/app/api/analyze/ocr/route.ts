import { NextRequest, NextResponse } from "next/server";
import { analyzeScam } from "@/lib/scamAnalyzer";
import { analyzeImageWithGemini } from "@/lib/gemini";
import { createRateLimiter } from "@/lib/rateLimit";
import { classifyRiskScore } from "@/lib/utils";

const checkRateLimit = createRateLimiter(60 * 1000, 10);
const MAX_PAYLOAD_BYTES = 1.5 * 1024 * 1024; // 1.5MB total JSON payload
const MAX_BASE64_LENGTH = 1_200_000; // ~850KB binary image
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";

    if (!checkRateLimit(ip)) {
      return NextResponse.json(
        { error: "Terlalu banyak permintaan. Silakan tunggu 1 menit sebelum mencoba lagi." },
        { status: 429 }
      );
    }

    const contentLength = req.headers.get("content-length");
    if (contentLength && parseInt(contentLength, 10) > MAX_PAYLOAD_BYTES) {
      return NextResponse.json(
        { error: "Ukuran payload terlalu besar (Maks. 1.5MB)" },
        { status: 413 }
      );
    }

    const body = await req.json();
    const rawText = typeof body.text === "string" ? body.text.trim() : "";
    const rawImageBase64 =
      typeof body.imageBase64 === "string" ? body.imageBase64.trim() : "";
    const mimeType =
      typeof body.mimeType === "string" ? body.mimeType.trim().toLowerCase() : "";

    const hasValidImage =
      rawImageBase64.length > 0 &&
      rawImageBase64.length <= MAX_BASE64_LENGTH &&
      ALLOWED_MIME_TYPES.has(mimeType);

    if (!rawText && !hasValidImage) {
      return NextResponse.json(
        { error: "Teks OCR atau gambar yang valid tidak ditemukan" },
        { status: 400 }
      );
    }

    // Run deterministic text engine (skip text-only Gemini if multimodal image is supplied)
    const textAnalysis = await analyzeScam(rawText, { skipAi: hasValidImage });

    let finalScore = textAnalysis.score;
    let summaryText =
      textAnalysis.aiReasoning?.join(" ") ||
      (textAnalysis.reasons.length > 0
        ? "Ditemukan pola teks yang mencurigakan pada gambar."
        : "Tidak ditemukan pola penipuan yang jelas pada teks gambar.");
    let combinedReasons = [...textAnalysis.reasons];
    let multimodalUsed = false;
    let multimodalScore = textAnalysis.debug?.aiScore ?? 0;

    let visualForensics: {
      isReceiptOrTransfer: boolean;
      tamperingDetected: boolean;
      findings: string[];
    } | null = null;

    if (hasValidImage) {
      const forensics = await analyzeImageWithGemini({
        imageBase64: rawImageBase64,
        mimeType,
        ocrText: rawText,
      });

      if (forensics) {
        multimodalUsed = true;
        multimodalScore = forensics.risk_score;

        if (forensics.tampering_detected) {
          // Visual tampering on a transfer receipt is a strong scam signal even if text looks normal
          finalScore = Math.min(
            100,
            Math.max(
              75,
              forensics.risk_score,
              Math.round(textAnalysis.score * 0.35 + forensics.risk_score * 0.65)
            )
          );
        } else if (rawText.length < 15) {
          // Minimal OCR text — rely primarily on multimodal visual assessment
          finalScore = Math.max(0, Math.min(100, Math.round(forensics.risk_score)));
        } else {
          finalScore = Math.max(
            0,
            Math.min(
              100,
              Math.round(textAnalysis.score * 0.6 + forensics.risk_score * 0.4)
            )
          );
        }

        summaryText = forensics.summary;
        visualForensics = {
          isReceiptOrTransfer: Boolean(forensics.is_receipt_or_transfer),
          tamperingDetected: Boolean(forensics.tampering_detected),
          findings: forensics.visual_forensics_findings,
        };

        const taggedVisual = forensics.visual_forensics_findings.map((item) =>
          forensics.tampering_detected
            ? `[BERBAHAYA] Forensik Visual: ${item}`
            : `[FORENSIK VISUAL] ${item}`
        );

        const taggedContent = forensics.content_findings.map(
          (item) => `[AI KONTEN] ${item}`
        );

        combinedReasons = [
          ...new Set([...taggedVisual, ...taggedContent, ...textAnalysis.reasons]),
        ];
      }
    }

    const { label } = classifyRiskScore(finalScore);

    const responseData: Record<string, unknown> = {
      success: true,
      text: rawText,
      score: finalScore,
      category: label,
      confidence: multimodalUsed ? "Tinggi" : textAnalysis.confidence,
      analysis: summaryText,
      details: combinedReasons,
      visualForensics,
      source: multimodalUsed
        ? "ocr+multimodal_forensics"
        : "ocr+heuristic_fallback",
    };

    if (process.env.NODE_ENV === "development") {
      responseData.debug = {
        layer1Score: textAnalysis.debug?.layer1Score ?? 0,
        layer2Score: textAnalysis.debug?.layer2Score ?? 0,
        baseScore: textAnalysis.debug?.baseScore ?? textAnalysis.score,
        aiScore: multimodalScore,
        scoreDiff: Math.abs(
          (textAnalysis.debug?.baseScore ?? textAnalysis.score) - multimodalScore
        ),
        multimodalUsed,
        textLength: textAnalysis.textLength,
        normalizedText: textAnalysis.normalizedText ?? "",
        categoryDetails: textAnalysis.categoryDetails,
        combosBonuses: textAnalysis.combosBonuses,
      };
    }

    return NextResponse.json(responseData);
  } catch (err) {
    console.error("[analyze/ocr] error:", err);
    return NextResponse.json(
      { error: "Analisis gagal. Silakan coba lagi." },
      { status: 500 }
    );
  }
}
