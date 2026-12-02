import { NextResponse } from "next/server";
import { analyzeScam } from "@/lib/scamAnalyzer";
import { createRateLimiter } from "@/lib/rateLimit";

const checkRateLimit = createRateLimiter(60 * 1000, 10);

export async function POST(req: Request) {
  try {
    const ip = req.headers.get("x-forwarded-for") || "unknown";
    if (!checkRateLimit(ip)) {
      return NextResponse.json(
        { error: "Terlalu banyak permintaan. Silakan tunggu 1 menit sebelum mencoba lagi." },
        { status: 429 }
      );
    }

    const contentLength = req.headers.get("content-length");
    if (contentLength && parseInt(contentLength) > 1024 * 100) { // 100KB limit
      return NextResponse.json({ error: "Payload too large" }, { status: 413 });
    }

    const body = await req.json();
    const { text } = body;

    if (!text || typeof text !== "string") {
      return NextResponse.json({ error: "Invalid text provided" }, { status: 400 });
    }
    if (text.length > 2000) {
      return NextResponse.json({ error: "Teks terlalu panjang (Maks. 2000 karakter)" }, { status: 400 });
    }

    // Call unified engine (Layer 1 + Layer 2 + Layer 3)
    const analysis = await analyzeScam(text);

    return NextResponse.json({
      score: analysis.score,
      category: analysis.label,
      confidence: analysis.confidence,
      isMock: false,
      analysis: analysis.aiReasoning?.join(" ") || (analysis.reasons.length > 0 
        ? "Ditemukan pola yang mencurigakan." 
        : "Tidak ditemukan pola penipuan yang jelas."),
      details: analysis.reasons,
      debug: analysis.debug
    });

  } catch (error) {
    console.error("Chat Analysis Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
