// src/lib/domainAge.ts
// Utility untuk mengecek umur domain via RDAP (free, no API key needed)
import { parseDomainInfo } from "./domainUtils";

export interface DomainAgeResult {
  domain: string;
  createdAt: string | null;
  ageInDays: number | null;
  ageLabel: string;
  riskLevel: "none" | "medium" | "high";
  riskScore: number;
  reason: string;
  source: "rdap" | "fallback" | "error";
}

/**
 * Ekstrak registrable root domain (eTLD+1) bersih dari URL
 */
export function extractDomain(url: string): string {
  const info = parseDomainInfo(url);
  return info.registrableDomain || info.hostname;
}

/**
 * Hitung selisih hari antara dua tanggal
 */
function daysBetween(dateStr: string): number {
  const created = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - created.getTime();
  return Math.floor(diffMs / (1000 * 60 * 60 * 24));
}

/**
 * Format umur domain menjadi label yang mudah dibaca
 */
function formatAgeLabel(days: number): string {
  if (days < 1) return "Kurang dari 1 hari";
  if (days < 30) return `${days} hari`;
  if (days < 365) {
    const months = Math.floor(days / 30);
    return `±${months} bulan`;
  }
  const years = Math.floor(days / 365);
  const months = Math.floor((days % 365) / 30);
  return months > 0 ? `${years} tahun ${months} bulan` : `${years} tahun`;
}

/**
 * Cek umur domain menggunakan RDAP (Registration Data Access Protocol)
 * Menggunakan registrableDomain (eTLD+1) agar subdomain & multi-part TLD seperti .co.id akurat.
 */
export async function checkDomainAge(url: string): Promise<DomainAgeResult> {
  const domainInfo = parseDomainInfo(url);
  const domain = domainInfo.registrableDomain || domainInfo.hostname;

  if (domainInfo.isIp || /^\d{1,3}(\.\d{1,3}){3}$/.test(domain)) {
    return {
      domain,
      createdAt: null,
      ageInDays: null,
      ageLabel: "IP Address",
      riskLevel: "none",
      riskScore: 0,
      reason: "Target adalah IP address, bukan domain.",
      source: "fallback",
    };
  }

  if (!domain) {
    return {
      domain: "",
      createdAt: null,
      ageInDays: null,
      ageLabel: "Tidak diketahui",
      riskLevel: "none",
      riskScore: 0,
      reason: "Nama domain tidak dapat diekstrak.",
      source: "error",
    };
  }

  try {
    const rdapUrl = `https://rdap.org/domain/${encodeURIComponent(domain)}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    const res = await fetch(rdapUrl, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`RDAP responded ${res.status}`);
    }

    const data = await res.json();

    const events: Array<{ eventAction: string; eventDate: string }> =
      data.events ?? [];

    const creationEvent = events.find(
      (e) => e.eventAction === "registration"
    );
    const fallbackEvent = events.find(
      (e) => e.eventAction === "last changed"
    );

    const eventToUse = creationEvent ?? fallbackEvent;

    if (!eventToUse?.eventDate) {
      return {
        domain,
        createdAt: null,
        ageInDays: null,
        ageLabel: "Tidak diketahui",
        riskLevel: "none",
        riskScore: 0,
        reason: "Informasi tanggal registrasi domain tidak tersedia.",
        source: "rdap",
      };
    }

    const ageInDays = daysBetween(eventToUse.eventDate);
    const ageLabel = formatAgeLabel(ageInDays);

    let riskLevel: "none" | "medium" | "high" = "none";
    let riskScore = 0;
    let reason = "";

    if (ageInDays < 7) {
      riskLevel = "high";
      riskScore = 40;
      reason = `Domain sangat baru (${ageLabel}). Domain yang baru dibuat < 7 hari sangat berisiko tinggi — ini pola umum website scam/phishing.`;
    } else if (ageInDays < 30) {
      riskLevel = "medium";
      riskScore = 20;
      reason = `Domain baru dibuat (${ageLabel}). Domain berumur < 30 hari patut diwaspadai karena scammer sering membuat domain baru untuk menghindari blacklist.`;
    } else if (ageInDays < 90) {
      riskLevel = "none";
      riskScore = 5;
      reason = `Domain berumur ${ageLabel}. Tergolong masih muda tapi sudah melewati threshold kritis.`;
    } else {
      riskLevel = "none";
      riskScore = 0;
      reason = `Domain sudah berumur ${ageLabel}. Umur domain yang cukup lama merupakan indikator positif.`;
    }

    return {
      domain,
      createdAt: eventToUse.eventDate,
      ageInDays,
      ageLabel,
      riskLevel,
      riskScore,
      reason,
      source: "rdap",
    };
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : "Unknown error";

    return {
      domain,
      createdAt: null,
      ageInDays: null,
      ageLabel: "Tidak dapat dicek",
      riskLevel: "none",
      riskScore: 0,
      reason: `Umur domain tidak dapat diverifikasi (${errorMessage}). Ini bisa karena registrar menggunakan WHOIS privacy atau tidak mendukung RDAP.`,
      source: "error",
    };
  }
}
