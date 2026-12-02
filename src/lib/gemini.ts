import { GoogleGenAI } from "@google/genai";

export interface GeminiAnalysisResult {
  risk_score: number;
  risk_level: "AMAN" | "PERLU DIWASPADAI" | "KEMUNGKINAN PENIPUAN";
  indicators: string[];
  reasoning: string[];
}

export interface GeminiUrlAnalysisInput {
  rawUrl: string;
  resolvedUrl: string;
  registrableDomain: string;
  subdomain: string;
  heuristicScore: number;
  heuristicReasons: string[];
  domainAgeLabel: string;
  contentScore: number;
  contentReasons: string[];
  pageSummary?: {
    title: string;
    metaDescription: string;
    bodySnippet: string;
    hasLoginForm: boolean;
    hasSensitiveInputs: boolean;
  } | null;
}

export interface GeminiUrlAnalysisResult {
  risk_score: number;
  risk_level: "RELATIF AMAN" | "PERLU DIWASPADAI" | "PENIPUAN SANGAT MUNGKIN";
  summary: string;
  indicators: string[];
  reasoning: string[];
}

export interface GeminiImageForensicsInput {
  imageBase64: string;
  mimeType: string;
  ocrText: string;
}

export interface GeminiImageForensicsResult {
  risk_score: number;
  risk_level: "RELATIF AMAN" | "PERLU DIWASPADAI" | "PENIPUAN SANGAT MUNGKIN";
  is_receipt_or_transfer: boolean;
  tampering_detected: boolean;
  summary: string;
  content_findings: string[];
  visual_forensics_findings: string[];
  indicators: string[];
}

type GeminiContentInput = Parameters<
  GoogleGenAI["models"]["generateContent"]
>[0]["contents"];

async function runGeminiJsonRequest<T>(
  contents: GeminiContentInput,
  timeoutMs = 10000
): Promise<T | null> {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return null;
  }

  try {
    const ai = new GoogleGenAI({ apiKey });

    const fetchPromise = ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents,
      config: {
        temperature: 0.2,
      },
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(
        () => reject(new Error(`Gemini API timeout exceeded ${timeoutMs}ms`)),
        timeoutMs
      );
    });

    const response = await Promise.race([fetchPromise, timeoutPromise]);
    const responseText = response.text || "";
    const cleanedText = responseText
      .replace(/```json/g, "")
      .replace(/```/g, "")
      .trim();

    return JSON.parse(cleanedText) as T;
  } catch (error) {
    console.error("Gemini API Error:", error);
    return null;
  }
}

export async function evaluateWithGemini(
  text: string
): Promise<GeminiAnalysisResult | null> {
  const prompt = `Analyze this message. Do not focus primarily on keywords. 
Evaluate:
1. Sender intent
2. Social engineering indicators
3. Impersonation attempts
4. Manipulation techniques
5. Information gathering behavior
6. Trust-building tactics
7. Urgency tactics
8. Reward exploitation
9. Risk level

Message:
"${text}"

Return exactly one valid JSON object (no markdown, no backticks) with the following schema:
{
  "risk_score": number (0-100),
  "risk_level": "AMAN" | "PERLU DIWASPADAI" | "KEMUNGKINAN PENIPUAN",
  "indicators": string[] (brief phrases of detected patterns),
  "reasoning": string[] (explanations of WHY it is suspicious based on intent)
}`;

  const result = await runGeminiJsonRequest<GeminiAnalysisResult>(prompt, 10000);
  if (
    result &&
    typeof result.risk_score === "number" &&
    Array.isArray(result.reasoning)
  ) {
    return result;
  }
  return null;
}

export async function evaluateUrlWithGemini(
  input: GeminiUrlAnalysisInput
): Promise<GeminiUrlAnalysisResult | null> {
  const pageContext = input.pageSummary
    ? `Judul Halaman: ${input.pageSummary.title || "(tidak ada)"}
Deskripsi Meta: ${input.pageSummary.metaDescription || "(tidak ada)"}
Memiliki Form Login: ${input.pageSummary.hasLoginForm ? "Ya" : "Tidak"}
Memiliki Input Sensitif (OTP/PIN/KTP/Kartu): ${input.pageSummary.hasSensitiveInputs ? "Ya" : "Tidak"}
Cuplikan Teks Halaman: ${input.pageSummary.bodySnippet || "(kosong)"}`
    : "Konten halaman tidak berhasil diambil atau diblokir oleh WAF.";

  const prompt = `Kamu adalah analis keamanan siber untuk pengguna awam di Indonesia. Evaluasi keamanan URL berikut secara kontekstual (jangan hanya terpaku pada satu kata kunci).

Data URL:
- URL Input: ${input.rawUrl}
- URL Tujuan Akhir: ${input.resolvedUrl}
- Domain Utama (Registrable Domain): ${input.registrableDomain}
- Subdomain: ${input.subdomain || "(tidak ada)"}
- Umur Domain: ${input.domainAgeLabel}
- Skor Heuristik URL: ${input.heuristicScore}/100
- Temuan Heuristik URL: ${input.heuristicReasons.join(" | ")}
- Skor Konten HTML: ${input.contentScore}/100
- Temuan Konten HTML: ${input.contentReasons.join(" | ")}

Ringkasan Konten:
${pageContext}

Tugasmu:
1. Evaluasi apakah URL ini sah, mencurigakan, atau phishing/scam (misal: subdomain spoofing, typosquatting, penyamaran bank/e-wallet/pemerintah Indonesia, pengumpulan OTP/PIN/KTP, atau link undian palsu).
2. Jika ini adalah website bisnis/artikel/edukasi/login yang wajar dan tidak meniru pihak lain, jangan beri skor tinggi.
3. Berikan ringkasan penjelasan dalam Bahasa Indonesia yang jelas, spesifik, dan mudah dimengerti orang awam.

Kembalikan TEPAT satu objek JSON valid (tanpa markdown, tanpa backticks):
{
  "risk_score": number (0-100),
  "risk_level": "RELATIF AMAN" | "PERLU DIWASPADAI" | "PENIPUAN SANGAT MUNGKIN",
  "summary": string (1-3 kalimat ringkasan untuk user awam dalam Bahasa Indonesia),
  "indicators": string[] (frasa singkat indikator utama dalam Bahasa Indonesia),
  "reasoning": string[] (poin penjelasan kontekstual dalam Bahasa Indonesia)
}`;

  const result = await runGeminiJsonRequest<GeminiUrlAnalysisResult>(prompt, 10000);
  if (
    result &&
    typeof result.risk_score === "number" &&
    typeof result.summary === "string" &&
    Array.isArray(result.reasoning)
  ) {
    return result;
  }
  return null;
}

export async function analyzeImageWithGemini(
  input: GeminiImageForensicsInput
): Promise<GeminiImageForensicsResult | null> {
  const cleanBase64 = input.imageBase64.replace(/^data:[^;]+;base64,/, "").trim();
  if (!cleanBase64) return null;

  const prompt = `Kamu adalah ahli forensik digital dan analis anti-penipuan Indonesia. Analisis gambar screenshot ini bersama teks OCR yang diekstrak.

Teks OCR Pendukung:
"""
${input.ocrText.slice(0, 4000)}
"""

Lakukan DUA analisis sekaligus secara objektif:
A. ANALISIS KONTEN TEKS & KONTEKS:
   - Periksa apakah screenshot berisi percakapan penipuan, lowongan kerja palsu, undian berhadiah, investasi bodong/grup VIP kripto, permintaan OTP/PIN, phishing, atau rekayasa sosial.
   - Bedakan percakapan normal/kasual dari penipuan nyata.

B. DETEKSI KEJANGGALAN VISUAL / FORENSIK EDITAN STRUK TRANSFER:
   - Tentukan apakah gambar merupakan bukti transfer / struk pembayaran bank/e-wallet (BCA, BRI, Mandiri, BNI, BSI, DANA, OVO, GoPay, ShopeePay, QRIS, dll.).
   - Periksa tanda-tanda manipulasi/editan visual:
     1. Ketidakkonsistenan jenis font, ketebalan, warna, atau ukuran teks pada nominal uang, tanggal/jam, atau nomor referensi.
     2. Perataan (alignment) teks yang melenceng atau spasi tidak wajar.
     3. Artefak tempelan, kotak warna latar belakang berbeda, blur/pixelation janggal di sekitar area nominal atau nama penerima.
     4. Format struk bank/e-wallet yang janggal, typo aneh pada template resmi, atau detail status transaksi yang kontradiktif.
   - Jika tidak ditemukan bukti editan visual, nyatakan dengan jelas dan jangan mengada-ada.

Kembalikan TEPAT satu objek JSON valid (tanpa markdown, tanpa backticks) dengan skema berikut:
{
  "risk_score": number (0-100),
  "risk_level": "RELATIF AMAN" | "PERLU DIWASPADAI" | "PENIPUAN SANGAT MUNGKIN",
  "is_receipt_or_transfer": boolean,
  "tampering_detected": boolean,
  "summary": string (1-3 kalimat ringkasan jelas dalam Bahasa Indonesia untuk pengguna awam),
  "content_findings": string[] (daftar temuan isi/konteks pesan dalam Bahasa Indonesia),
  "visual_forensics_findings": string[] (daftar temuan forensik visual/keaslian gambar dalam Bahasa Indonesia),
  "indicators": string[] (frasa singkat indikator utama)
}`;

  const result = await runGeminiJsonRequest<GeminiImageForensicsResult>(
    [
      {
        inlineData: {
          data: cleanBase64,
          mimeType: input.mimeType,
        },
      },
      prompt,
    ],
    15000
  );

  if (
    result &&
    typeof result.risk_score === "number" &&
    typeof result.summary === "string" &&
    Array.isArray(result.content_findings) &&
    Array.isArray(result.visual_forensics_findings)
  ) {
    return result;
  }

  return null;
}
