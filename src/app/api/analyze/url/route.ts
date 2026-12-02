import { NextRequest, NextResponse } from "next/server";
import { checkDomainAge } from "@/lib/domainAge";
import {
  analyzeUrl,
  isOfficialOrTrustedDomain,
  SHORTLINK_DOMAINS,
} from "@/lib/urlAnalyzer";
import { analyzeContent, type PageSummary } from "@/lib/contentAnalyzer";
import { fetchDiagnostic } from "@/lib/fetchDiagnostic";
import { parseDomainInfo } from "@/lib/domainUtils";
import { assertSafeUrl, UnsafeUrlError } from "@/lib/networkSecurity";
import { createRateLimiter } from "@/lib/rateLimit";
import { evaluateUrlWithGemini } from "@/lib/gemini";
import { classifyRiskScore, type RiskLabel, type RiskLevel } from "@/lib/utils";

// Rate limit: 15 requests per minute per IP
const checkRateLimit = createRateLimiter(60 * 1000, 15);

interface AnalysisResult {
  score: number;
  label: RiskLabel;
  analysis?: string;
  details: string[];
  urlDetails?: string[];
  contentDetails?: string[];
  source?: string;
  riskLevel?: RiskLevel;
  extractedFeatures?: Record<string, unknown>;
}

function isShortlink(url: string): boolean {
  const { registrableDomain } = parseDomainInfo(url);
  return SHORTLINK_DOMAINS.has(registrableDomain);
}

/**
 * Resolves redirects manually with SSRF validation on every single hop.
 */
async function resolveRedirectSafely(
  initialUrl: string,
  maxHops = 5
): Promise<{ finalUrl: string; dnsResolved: boolean; blockedReason?: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop < maxHops; hop++) {
    let safetyCheck;
    try {
      safetyCheck = await assertSafeUrl(currentUrl);
    } catch (err) {
      return {
        finalUrl: currentUrl,
        dnsResolved: false,
        blockedReason:
          err instanceof Error ? err.message : "URL tujuan redirect diblokir.",
      };
    }

    if (!safetyCheck.dnsResolved) {
      return { finalUrl: currentUrl, dnsResolved: false };
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5_000);

      const res = await fetch(currentUrl, {
        method: "HEAD",
        redirect: "manual",
        signal: controller.signal,
      });
      clearTimeout(timeout);

      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = nextUrl;
        continue;
      }

      return { finalUrl: currentUrl, dnsResolved: true };
    } catch {
      return { finalUrl: currentUrl, dnsResolved: true };
    }
  }

  return { finalUrl: currentUrl, dnsResolved: true };
}

async function checkGoogleSafeBrowsing(url: string): Promise<boolean | null> {
  const apiKey = process.env.GOOGLE_SAFE_BROWSING_API_KEY;
  if (!apiKey) return null;

  const endpoint = `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${apiKey}`;
  const body = {
    client: { clientId: "cekdulu-id", clientVersion: "1.0.0" },
    threatInfo: {
      threatTypes: [
        "MALWARE",
        "SOCIAL_ENGINEERING",
        "UNWANTED_SOFTWARE",
        "POTENTIALLY_HARMFUL_APPLICATION",
      ],
      platformTypes: ["ANY_PLATFORM"],
      threatEntryTypes: ["URL"],
      threatEntries: [{ url }],
    },
  };

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8_000),
    });

    if (!res.ok) return null;

    const data = await res.json();
    return Array.isArray(data.matches) && data.matches.length > 0;
  } catch {
    return null;
  }
}

function buildFallbackSummary(
  score: number,
  domain: string,
  hasAiUnavailable = true
): string {
  const { label } = classifyRiskScore(score);
  const suffix = hasAiUnavailable ? "" : "";
  if (score <= 30) {
    return `Tautan menuju '${domain}' berstatus ${label} (${score}/100). Tidak ditemukan indikasi kuat phishing atau penipuan, namun tetap berhati-hati sebelum memasukkan data sensitif.${suffix}`;
  }
  if (score <= 70) {
    return `Tautan menuju '${domain}' berstatus ${label} (${score}/100). Terdapat beberapa sinyal mencurigakan pada struktur URL atau kontennya—verifikasi keaslian situs sebelum bertransaksi.${suffix}`;
  }
  return `Tautan menuju '${domain}' berstatus ${label} (${score}/100). Ditemukan indikasi kuat phishing, penyamaran merek, atau pengumpulan data sensitif. Hindari mengeklik atau memasukkan informasi apa pun.${suffix}`;
}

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

    const body = await req.json();
    const rawUrl: string = (body.url ?? "").trim();

    if (!rawUrl) {
      return NextResponse.json(
        { error: "URL tidak boleh kosong" },
        { status: 400 }
      );
    }

    const urlToCheck =
      rawUrl.startsWith("http://") || rawUrl.startsWith("https://")
        ? rawUrl
        : `https://${rawUrl}`;

    // Validate initial URL against SSRF before any network operation
    let initialSafety;
    try {
      initialSafety = await assertSafeUrl(urlToCheck);
    } catch (err) {
      if (err instanceof UnsafeUrlError) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      throw err;
    }

    let dnsResolved = initialSafety.dnsResolved;

    // 1. Resolve shortlinks / initial redirects safely (only if DNS resolved)
    let resolvedUrl = urlToCheck;
    let wasShortlink = isShortlink(urlToCheck);

    if (dnsResolved) {
      const redirectCheck = await resolveRedirectSafely(urlToCheck);
      if (redirectCheck.blockedReason) {
        return NextResponse.json(
          { error: redirectCheck.blockedReason },
          { status: 400 }
        );
      }

      dnsResolved = redirectCheck.dnsResolved;

      if (redirectCheck.finalUrl !== urlToCheck) {
        resolvedUrl = redirectCheck.finalUrl;
        if (!wasShortlink) {
          const origDomain = parseDomainInfo(urlToCheck).registrableDomain;
          const destDomain = parseDomainInfo(resolvedUrl).registrableDomain;
          if (origDomain !== destDomain) {
            wasShortlink = true;
          }
        }
      }
    }

    // 2. Google Safe Browsing check on final destination
    const gsbFlagged = await checkGoogleSafeBrowsing(resolvedUrl);

    if (gsbFlagged === true) {
      const score = 100;
      const details = [
        "URL ini terdeteksi berbahaya oleh Google Safe Browsing.",
        "Tautan telah dilaporkan dan diverifikasi sebagai situs penipuan, malware, atau phishing.",
      ];
      if (wasShortlink) {
        details.unshift(`Tautan mengarah ke tujuan akhir: ${resolvedUrl}`);
      }
      return NextResponse.json({
        score,
        label: "PENIPUAN SANGAT MUNGKIN" as RiskLabel,
        riskLevel: "Tinggi" as RiskLevel,
        analysis:
          "Google Safe Browsing menandai tautan ini sebagai situs berbahaya (phishing atau malware). Jangan lanjutkan membuka situs ini.",
        details,
        urlDetails: details,
        source: "google_safe_browsing",
        resolvedUrl: wasShortlink ? resolvedUrl : undefined,
      });
    }

    // 3. URL Heuristic Engine
    let heuristic = analyzeUrl(resolvedUrl);
    const domainInfo = parseDomainInfo(resolvedUrl);

    // Trusted Domain Short-Circuit:
    // Jika domain utama resmi/terpercaya dan tidak redirect ke domain eksternal mencurigakan,
    // langsung kembalikan skor aman (<= 10) tanpa penalti scraping atau false positive konten.
    if (heuristic.isTrusted) {
      const trustedDetails = [...heuristic.reasons];
      if (wasShortlink) {
        trustedDetails.unshift(
          `Sistem telah menelusuri pengalihan tautan (${rawUrl}) ke tujuan resmi: ${resolvedUrl}`
        );
      }
      if (gsbFlagged === false) {
        trustedDetails.push("Tidak ditemukan ancaman di Google Safe Browsing.");
      }

      return NextResponse.json({
        score: 0,
        label: "RELATIF AMAN" as RiskLabel,
        riskLevel: "Rendah" as RiskLevel,
        analysis: `Tautan mengarah ke domain resmi terpercaya (${domainInfo.registrableDomain}). Situs ini aman dan terverifikasi.`,
        details: trustedDetails,
        urlDetails: trustedDetails,
        contentDetails: [],
        source: "trusted_domain_whitelist",
        extractedFeatures: heuristic.extractedFeatures,
        resolvedUrl: wasShortlink ? resolvedUrl : undefined,
      });
    }

    // 4. Domain Age Detection (menggunakan registrableDomain / eTLD+1)
    let domainAgeScore = 0;
    let domainAgeDays: number | null = null;
    let domainAgeLabel = "Tidak diketahui";

    try {
      const domainAge = await checkDomainAge(resolvedUrl);
      domainAgeScore = domainAge.riskScore;
      domainAgeDays = domainAge.ageInDays;
      domainAgeLabel = domainAge.ageLabel;
      heuristic.reasons.push(domainAge.reason);
    } catch (error) {
      console.error("Domain age check failed:", error);
    }

    // 5. Live Content Fetch & Analysis (lewati live HTTP fetch jika DNS tidak aktif / belum terdaftar)
    let urlDetails = [...heuristic.reasons];
    let contentDetails: string[] = [];
    let contentScore = 0;
    let uncertaintyPenalty = 0;
    let pageSummary: PageSummary | null = null;
    let fetchDiagnosticsData = null;

    if (!dnsResolved) {
      uncertaintyPenalty += 10;
      contentDetails.push(
        "Domain tidak terdaftar / tidak aktif di DNS (konten halaman tidak dapat diambil)."
      );
      fetchDiagnosticsData = {
        status: "FAILED",
        statusCode: null,
        finalUrl: resolvedUrl,
        redirectCount: 0,
        failureReason: "DNS_NOT_FOUND",
        hasSslError: false,
        sslErrorDetails: null,
        isWafBlocked: false,
        isSsrfBlocked: false,
        contentType: null,
        truncated: false,
        html: null,
      };
    } else {
      try {
        const diagnostics = await fetchDiagnostic(resolvedUrl);
        fetchDiagnosticsData = {
          ...diagnostics,
          html: diagnostics.html ? `[${diagnostics.html.length} chars]` : null,
        };

        if (diagnostics.isSsrfBlocked) {
          return NextResponse.json(
            { error: diagnostics.failureReason || "URL diblokir demi keamanan." },
            { status: 400 }
          );
        }

        // If GET request uncovered an external redirect that HEAD missed, re-evaluate finalUrl
        let effectiveUrl = resolvedUrl;
        if (diagnostics.finalUrl && diagnostics.finalUrl !== resolvedUrl) {
          effectiveUrl = diagnostics.finalUrl;
          const finalDomainInfo = parseDomainInfo(effectiveUrl);
          if (
            finalDomainInfo.registrableDomain &&
            isOfficialOrTrustedDomain(finalDomainInfo.registrableDomain)
          ) {
            return NextResponse.json({
              score: 5,
              label: "RELATIF AMAN" as RiskLabel,
              riskLevel: "Rendah" as RiskLevel,
              analysis: `Tautan mengalihkan ke domain resmi terpercaya (${finalDomainInfo.registrableDomain}).`,
              details: [
                `Pengalihan menuju domain resmi terpercaya: ${effectiveUrl}`,
              ],
              urlDetails: [
                `Pengalihan menuju domain resmi terpercaya: ${effectiveUrl}`,
              ],
              contentDetails: [],
              source: "trusted_redirect_whitelist",
              resolvedUrl: effectiveUrl,
            });
          }
          if (finalDomainInfo.registrableDomain !== domainInfo.registrableDomain) {
            heuristic = analyzeUrl(effectiveUrl);
            urlDetails = [
              `Tautan melakukan pengalihan ke domain berbeda: ${effectiveUrl}`,
              ...heuristic.reasons,
            ];
          }
        }

        if (diagnostics.html) {
          const contentAnalysis = analyzeContent(diagnostics.html, {
            isUntrustedDomain: !heuristic.isTrusted,
            isNewDomain: domainAgeDays !== null && domainAgeDays < 30,
            hasUrlRiskSignals: heuristic.score >= 25,
          });
          contentDetails = contentAnalysis.reasons;
          contentScore = contentAnalysis.score;
          pageSummary = contentAnalysis.summary;
        }

        if (diagnostics.hasSslError) {
          uncertaintyPenalty += 15;
          contentDetails.push(
            `Masalah Keamanan SSL/TLS: Sertifikat situs tidak valid atau kadaluarsa (${diagnostics.sslErrorDetails}).`
          );
        }

        if (diagnostics.isWafBlocked && !diagnostics.html) {
          contentDetails.push(
            `Situs membatasi pemindaian otomatis (proteksi anti-bot / WAF status ${diagnostics.statusCode}). Penilaian difokuskan pada struktur URL, reputasi, dan umur domain.`
          );
        } else if (diagnostics.status !== "SUCCESS" && !diagnostics.html) {
          uncertaintyPenalty += 10;
          contentDetails.push(
            `Isi halaman tidak dapat diverifikasi langsung (${diagnostics.failureReason || "koneksi gagal"}).`
          );
        }
      } catch {
        uncertaintyPenalty += 10;
        contentDetails.push(
          "Sistem tidak dapat menjangkau halaman ini untuk memindai kontennya."
        );
      }
    }

    // 6. Combine heuristic signals
    const baseUrlScore = heuristic.score;
    const maxMajorRisk = Math.max(baseUrlScore, contentScore);
    const baseCombinedScore = Math.min(
      100,
      maxMajorRisk + domainAgeScore + uncertaintyPenalty
    );

    // 7. Layer 3: Contextual Gemini AI Evaluation (with safe fallback)
    let finalScore = baseCombinedScore;
    let analysisSummary = buildFallbackSummary(
      finalScore,
      domainInfo.registrableDomain || domainInfo.hostname
    );
    let source =
      gsbFlagged === false
        ? "heuristic+content+google_safe_browsing"
        : "heuristic+content";

    const aiResult = await evaluateUrlWithGemini({
      rawUrl,
      resolvedUrl,
      registrableDomain: domainInfo.registrableDomain,
      subdomain: domainInfo.subdomain,
      heuristicScore: baseUrlScore,
      heuristicReasons: urlDetails,
      domainAgeLabel,
      contentScore,
      contentReasons: contentDetails,
      pageSummary,
    });

    if (aiResult) {
      finalScore = Math.max(
        0,
        Math.min(100, Math.round(baseCombinedScore * 0.8 + aiResult.risk_score * 0.2))
      );
      analysisSummary = aiResult.summary;
      source = `${source}+gemini`;

      for (const reason of aiResult.reasoning) {
        if (reason && !contentDetails.includes(reason)) {
          contentDetails.push(`[AI Analisis] ${reason}`);
        }
      }
    }

    const { label, riskLevel } = classifyRiskScore(finalScore);

    if (wasShortlink) {
      urlDetails.unshift(
        `Sistem telah membuka penyingkat/pengalihan URL (${rawUrl}) dan menganalisis tujuan akhir: ${resolvedUrl}`
      );
    }

    if (gsbFlagged === false) {
      urlDetails.push("Tidak ditemukan ancaman di Google Safe Browsing.");
    }

    const result: AnalysisResult = {
      score: finalScore,
      label,
      riskLevel,
      analysis: analysisSummary,
      urlDetails,
      contentDetails,
      details: urlDetails.concat(contentDetails),
      source,
      extractedFeatures: {
        ...heuristic.extractedFeatures,
        domainAgeLabel,
        fetchDiagnostics: fetchDiagnosticsData,
      },
    };

    return NextResponse.json({
      ...result,
      resolvedUrl: wasShortlink ? resolvedUrl : undefined,
    });
  } catch (err) {
    console.error("[analyze/url] unhandled error:", err);
    return NextResponse.json(
      { error: "Terjadi kesalahan internal. Silakan coba lagi." },
      { status: 500 }
    );
  }
}
