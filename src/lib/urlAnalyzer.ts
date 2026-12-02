import { domainToUnicode } from "url";
import { parseDomainInfo } from "./domainUtils";
import { classifyRiskScore, type RiskLevel } from "./utils";

export interface UrlFeatures {
  protocol: string;
  domain: string;
  unicodeDomain: string;
  registrableDomain: string;
  subdomain: string;
  publicSuffix: string;
  tld: string;
  urlLength: number;
  pathLength: number;
  queryParametersCount: number;
  subdomainCount: number;
  isIpAddress: boolean;
  isGovernmentDomain: boolean;
  isTrustedDomain: boolean;
  hasSuspiciousChars: boolean;
  isShortener: boolean;
  isPunycode: boolean;
}

export interface UrlAnalysisResult {
  score: number;
  riskLevel: RiskLevel;
  isTrusted: boolean;
  reasons: string[];
  extractedFeatures: UrlFeatures;
}

export const SHORTLINK_DOMAINS = new Set([
  "bit.ly",
  "tinyurl.com",
  "t.co",
  "ow.ly",
  "is.gd",
  "buff.ly",
  "short.io",
  "tiny.cc",
  "rb.gy",
  "cutt.ly",
  "shorturl.at",
  "s.id",
  "link.id",
  "lynk.id",
]);

const LOW_COST_TLDS = [
  ".my.id",
  ".biz.id",
  ".xyz",
  ".top",
  ".click",
  ".site",
  ".online",
  ".loan",
  ".work",
  ".gq",
  ".ml",
  ".cf",
  ".cfd",
  ".tk",
  ".ga",
  ".vip",
  ".pw",
  ".icu",
  ".cc",
];

const SENSITIVE_LURE_URL_REGEX =
  /(?:^|[^a-z0-9])(login|verify|secure|akun|promo|hadiah|klaim|bansos|update)(?:[^a-z0-9]|$)/i;

// Brand target Indonesia & global populer untuk deteksi typosquatting, homoglyph, & spoofing
const TARGET_BRANDS = [
  "bca",
  "klikbca",
  "bri",
  "mandiri",
  "bankmandiri",
  "bni",
  "bsi",
  "bankbsi",
  "btn",
  "cimb",
  "cimbniaga",
  "danamon",
  "seabank",
  "jago",
  "bankjago",
  "dana",
  "ovo",
  "gopay",
  "shopeepay",
  "linkaja",
  "shopee",
  "tokopedia",
  "lazada",
  "blibli",
  "tiktok",
  "jne",
  "jnt",
  "sicepat",
  "posindonesia",
  "telkomsel",
  "xl",
  "indosat",
  "pln",
  "bpjs",
  "djp",
  "pajak",
  "komdigi",
  "kominfo",
  "whatsapp",
  "telegram",
  "google",
  "facebook",
  "paypal",
  "microsoft",
  "apple",
];

const FINANCIAL_SCAM_KEYWORDS = [
  "bantuan",
  "bansos",
  "prakerja",
  "pinjaman",
  "dana-kaget",
  "danakaget",
  "kompensasi",
  "subsidi",
  "pencairan",
  "blokir",
  "verifikasi-akun",
];

const REWARD_SCAM_KEYWORDS = [
  "hadiah",
  "bonus",
  "menang",
  "gratis",
  "undian",
  "giveaway",
  "klaim",
  "claim",
  "reward",
  "pemenang",
];

export const TRUSTED_DOMAINS = new Set([
  // Bank resmi Indonesia
  "bca.co.id",
  "klikbca.com",
  "bri.co.id",
  "bankmandiri.co.id",
  "bni.co.id",
  "bankbsi.co.id",
  "btn.co.id",
  "cimbniaga.co.id",
  "danamon.co.id",
  "seabank.co.id",
  "jago.com",
  "permatabank.com",
  "ocbc.id",
  "maybank.co.id",
  // E-Wallet & Fintech
  "dana.id",
  "ovo.id",
  "gopay.co.id",
  "gojek.com",
  "shopeepay.co.id",
  "linkaja.id",
  // Marketplace & Platform Sosial
  "tokopedia.com",
  "shopee.co.id",
  "lazada.co.id",
  "blibli.com",
  "bukalapak.com",
  "tiktok.com",
  "whatsapp.com",
  "telegram.org",
  // Logistik
  "jne.co.id",
  "jet.co.id",
  "jnt.co.id",
  "sicepat.com",
  "posindonesia.co.id",
  // Telko & Utilitas
  "telkomsel.com",
  "xl.co.id",
  "indosatooredoo.com",
  "ioh.co.id",
  "pln.co.id",
  // Platform Global
  "google.com",
  "github.com",
  "microsoft.com",
  "apple.com",
  "paypal.com",
  "facebook.com",
  "instagram.com",
]);

const HOMOGLYPH_MAP: Record<string, string> = {
  // Cyrillic lookalikes
  "а": "a",
  "е": "e",
  "ё": "e",
  "о": "o",
  "р": "p",
  "с": "c",
  "у": "y",
  "х": "x",
  "і": "i",
  "ї": "i",
  "ј": "j",
  "ѕ": "s",
  "ԁ": "d",
  "ԛ": "q",
  "ԝ": "w",
  "к": "k",
  "м": "m",
  "н": "h",
  "т": "t",
  "в": "b",
  // Greek / Latin extended lookalikes
  "α": "a",
  "β": "b",
  "ε": "e",
  "ι": "i",
  "κ": "k",
  "ν": "v",
  "ο": "o",
  "ρ": "p",
  "τ": "t",
  "υ": "u",
  "ω": "w",
  "ɡ": "g",
  "ɩ": "i",
  "ı": "i",
  "ł": "l",
  "ø": "o",
  "ß": "b",
};

function normalizeHomoglyphsAndLeet(input: string, oneAsI = false): string {
  const nfkd = input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");

  let mapped = "";
  for (const ch of nfkd) {
    mapped += HOMOGLYPH_MAP[ch] ?? ch;
  }

  return mapped
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
    .replace(/0/g, "o")
    .replace(/1/g, oneAsI ? "i" : "l")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/5/g, "s")
    .replace(/7/g, "t")
    .replace(/8/g, "b")
    .replace(/@/g, "a");
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        curr[j - 1] + 1,
        prev[j] + 1,
        prev[j - 1] + cost
      );
    }
    for (let j = 0; j <= b.length; j++) {
      prev[j] = curr[j];
    }
  }
  return prev[b.length];
}

export function isOfficialOrTrustedDomain(registrableDomain: string): boolean {
  const domain = registrableDomain.toLowerCase();
  return (
    TRUSTED_DOMAINS.has(domain) ||
    domain.endsWith(".go.id") ||
    domain.endsWith(".ac.id") ||
    domain.endsWith(".mil.id") ||
    domain.endsWith(".gov")
  );
}

function detectBrandTyposquatting(
  domainLabel: string,
  unicodeLabel: string
): { brand: string; method: string } | null {
  const variants = [
    normalizeHomoglyphsAndLeet(unicodeLabel, false),
    normalizeHomoglyphsAndLeet(unicodeLabel, true),
    normalizeHomoglyphsAndLeet(domainLabel, false),
    normalizeHomoglyphsAndLeet(domainLabel, true),
  ];

  const uniqueVariants = [...new Set(variants)];

  for (const variant of uniqueVariants) {
    const tokens = variant.split(/[-_.]+/).filter(Boolean);
    const collapsed = tokens.join("");

    for (const brand of TARGET_BRANDS) {
      // Exact token or collapsed match after homoglyph/leetspeak normalization
      if (tokens.includes(brand) || collapsed === brand) {
        return { brand, method: "Homoglyph / Kata Kunci Merek" };
      }

      // Brand embedded in longer domain (only >= 4 chars to avoid substring noise like 'bri' in 'pabrik')
      if (brand.length >= 4 && collapsed.includes(brand)) {
        return { brand, method: "Peniruan Nama Merek" };
      }

      // Fuzzy Levenshtein check per token and on collapsed domain label
      const candidates = [...tokens, collapsed];
      for (const cand of candidates) {
        if (Math.abs(cand.length - brand.length) > 2) continue;

        const maxDist =
          brand.length <= 3 ? 0 : brand.length <= 5 ? 1 : 2;
        if (maxDist === 0) continue;

        const dist = levenshteinDistance(cand, brand);
        if (dist > 0 && dist <= maxDist) {
          return {
            brand,
            method: `Typosquatting (jarak karakter ${dist} dari '${brand}')`,
          };
        }
      }
    }
  }

  return null;
}

export function analyzeUrl(rawUrl: string): UrlAnalysisResult {
  let score = 0;
  const reasons: string[] = [];

  let parsedUrl: URL;
  try {
    const urlToCheck =
      rawUrl.startsWith("http://") || rawUrl.startsWith("https://")
        ? rawUrl
        : `https://${rawUrl}`;
    parsedUrl = new URL(urlToCheck);
  } catch {
    return {
      score: 100,
      riskLevel: "Tinggi",
      isTrusted: false,
      reasons: [
        "URL tidak valid atau tidak dapat diurai. Tautan ini kemungkinan besar rusak atau berbahaya.",
      ],
      extractedFeatures: {
        protocol: "",
        domain: "",
        unicodeDomain: "",
        registrableDomain: "",
        subdomain: "",
        publicSuffix: "",
        tld: "",
        urlLength: rawUrl.length,
        pathLength: 0,
        queryParametersCount: 0,
        subdomainCount: 0,
        isIpAddress: false,
        isGovernmentDomain: false,
        isTrustedDomain: false,
        hasSuspiciousChars: false,
        isShortener: false,
        isPunycode: false,
      },
    };
  }

  const domainInfo = parseDomainInfo(parsedUrl.toString());
  const hostname = domainInfo.hostname;
  let unicodeDomain = hostname;
  try {
    unicodeDomain = domainToUnicode(hostname) || hostname;
  } catch {
    unicodeDomain = hostname;
  }

  const protocol = parsedUrl.protocol.replace(":", "").toUpperCase();
  const fullUrl = rawUrl.toLowerCase();
  const pathnameLower = parsedUrl.pathname.toLowerCase();
  const urlLength = rawUrl.length;
  const pathLength = parsedUrl.pathname.length;
  const queryParametersCount = Array.from(parsedUrl.searchParams.keys()).length;

  const isIpAddress = domainInfo.isIp;
  const registrableDomain = domainInfo.registrableDomain;
  const subdomain = domainInfo.subdomain;
  const publicSuffix = domainInfo.publicSuffix;
  const tld = publicSuffix ? `.${publicSuffix}` : "";
  const subdomainCount = subdomain
    ? subdomain.split(".").filter(Boolean).length
    : 0;

  const isGovernmentDomain =
    registrableDomain.endsWith(".go.id") ||
    registrableDomain.endsWith(".mil.id") ||
    registrableDomain.endsWith(".ac.id") ||
    registrableDomain.endsWith(".gov");

  const isTrustedDomain = isOfficialOrTrustedDomain(registrableDomain);
  const isShortener = SHORTLINK_DOMAINS.has(registrableDomain);
  const hasSuspiciousChars = /[-_]{2,}|[@\^]/.test(hostname);
  const isPunycode =
    hostname.includes("xn--") || unicodeDomain !== hostname;

  const features: UrlFeatures = {
    protocol,
    domain: hostname,
    unicodeDomain,
    registrableDomain,
    subdomain,
    publicSuffix,
    tld,
    urlLength,
    pathLength,
    queryParametersCount,
    subdomainCount,
    isIpAddress,
    isGovernmentDomain,
    isTrustedDomain,
    hasSuspiciousChars,
    isShortener,
    isPunycode,
  };

  // Trusted / Official Domain Short-Circuit (eTLD+1 terverifikasi)
  if (!isIpAddress && isTrustedDomain) {
    const trustedReason = isGovernmentDomain
      ? `Domain resmi institusi (${registrableDomain}): Menggunakan ekstensi terverifikasi '${tld}' yang diatur ketat.`
      : `Domain resmi terpercaya (${registrableDomain}): Tautan ini milik layanan atau institusi resmi yang terverifikasi.`;
    return {
      score: 0,
      riskLevel: "Rendah",
      isTrusted: true,
      reasons: [trustedReason],
      extractedFeatures: features,
    };
  }

  // 1. IP Address
  if (isIpAddress) {
    score += 50;
    reasons.push(
      "IP Address terdeteksi: Menggunakan alamat IP langsung alih-alih nama domain. Situs resmi selalu menggunakan nama domain yang jelas."
    );
  }

  // 2. Protocol HTTP
  if (protocol === "HTTP" && !isIpAddress) {
    score += 15;
    reasons.push(
      "Protokol tidak terenkripsi (HTTP): Koneksi ke situs ini tidak menggunakan HTTPS, sehingga data yang dikirim rentan disadap."
    );
  }

  // 3. APK download link
  if (pathnameLower.endsWith(".apk")) {
    score += 55;
    reasons.push(
      "Tautan file .APK terdeteksi: Mengunduh aplikasi langsung di luar Play Store merupakan modus umum pencurian OTP dan saldo m-banking."
    );
  }

  // 4. Subdomains & Subdomain Spoofing
  if (subdomain) {
    const subParts = subdomain.split(".").filter(Boolean);
    const hasEmbeddedDomainInSub =
      /\b[a-z0-9-]+\.(com|co\.id|id|go\.id|org|net)\b/i.test(subdomain) ||
      TRUSTED_DOMAINS.has(subdomain) ||
      subParts.some((p) => TRUSTED_DOMAINS.has(`${p}.id`) || TRUSTED_DOMAINS.has(`${p}.com`));

    const subBrandHit = detectBrandTyposquatting(subdomain, subdomain);

    if (hasEmbeddedDomainInSub) {
      score += 50;
      reasons.push(
        `Subdomain Spoofing Terdeteksi ('${subdomain}' di atas '${registrableDomain}'): Tautan menyematkan nama domain resmi sebagai subdomain untuk mengecoh korban.`
      );
    } else if (subBrandHit) {
      score += 45;
      reasons.push(
        `Subdomain Mencatut Merek '${subBrandHit.brand.toUpperCase()}' ('${subdomain}' pada '${registrableDomain}'): Taktik phishing dengan menaruh nama brand populer di subdomain domain tidak resmi.`
      );
    }
  }

  if (subdomainCount >= 3) {
    score += 25;
    reasons.push(
      `Jumlah Subdomain mencurigakan (${subdomainCount}): Menggunakan subdomain bertingkat untuk menyembunyikan domain utama (${registrableDomain}).`
    );
  } else if (subdomainCount === 2) {
    score += 10;
    reasons.push(
      `Subdomain berlapis (${subdomainCount}): Menggunakan lebih dari satu tingkat subdomain pada domain '${registrableDomain}'.`
    );
  }

  // 5. URL Length
  if (urlLength > 100) {
    score += 10;
    reasons.push(
      `URL terlalu panjang (${urlLength} karakter): Tautan panjang sering dipakai untuk menyembunyikan domain tujuan yang sebenarnya.`
    );
  }

  // 6. Shorteners
  if (isShortener) {
    score += 25;
    reasons.push(
      "Penyingkat URL (URL Shortener): Menggunakan layanan pemendek tautan yang sering dipakai untuk menyamarkan link tujuan asli."
    );
  }

  // 7. Low Cost TLDs
  const hasLowCostTld = LOW_COST_TLDS.some((t) =>
    registrableDomain.endsWith(t)
  );
  if (hasLowCostTld) {
    score += 15;
    reasons.push(
      `Ekstensi Domain Berisiko (${tld}): Domain menggunakan ekstensi berbiaya murah/gratis yang kerap dimanfaatkan untuk situs phishing sementara.`
    );

    if (subdomainCount > 0) {
      const hasHyphenatedSubdomain = subdomain
        .split(".")
        .some((p) => p.includes("-"));
      if (hasHyphenatedSubdomain) {
        score += 15;
        reasons.push(
          "Pola Subdomain Mencurigakan: Subdomain bertanda hubung di atas ekstensi domain murah."
        );
      }
    }
  }

  // 8. Suspicious Characters
  if (hasSuspiciousChars) {
    score += 15;
    reasons.push(
      "Karakter tidak wajar pada domain: Terdapat tanda hubung ganda atau karakter khusus pada nama domain."
    );
  }

  // 9. Government Impersonation
  const hasGovKeywords = /\b(pemerintah|kominfo|komdigi|kemen\w*|bansos|prakerja|pajak|djp)\b/i.test(
    hostname
  );
  if (!isGovernmentDomain && hasGovKeywords) {
    score += 45;
    reasons.push(
      "Indikasi Peniruan Instansi Pemerintah: Nama domain mengaitkan istilah pemerintah tanpa menggunakan domain resmi '.go.id'."
    );
  }

  // 10. Punycode / IDN Homograph Attack
  if (isPunycode) {
    score += 45;
    reasons.push(
      `Taktik Punycode / Homograph Terdeteksi ('${unicodeDomain}'): Domain menggunakan karakter Unicode khusus yang meniru huruf alfabet biasa untuk menipu mata.`
    );
  }

  // 11. Query Parameters
  if (queryParametersCount > 4) {
    score += 10;
    reasons.push(
      `Terlalu banyak parameter kueri (${queryParametersCount}): Tautan membawa parameter tambahan yang berlebihan.`
    );
  }

  // 12. Financial & Reward Scam Keywords in URL
  if (FINANCIAL_SCAM_KEYWORDS.some((kw) => fullUrl.includes(kw))) {
    score += 25;
    reasons.push(
      "Kata Kunci Penipuan Finansial pada URL: Tautan memuat kata pancingan seperti bantuan, bansos, pinjaman, atau dana kaget."
    );
  }

  if (REWARD_SCAM_KEYWORDS.some((kw) => fullUrl.includes(kw))) {
    score += 30;
    reasons.push(
      "Kata Kunci Undian/Hadiah pada URL: Tautan menjanjikan hadiah, klaim, atau bonus yang menjadi ciri khas jebakan phishing."
    );
  }

  // 13. Typosquatting & Homoglyph Check on Registrable Domain Label
  const unicodeLabel = unicodeDomain.includes(".")
    ? parseDomainInfo(unicodeDomain).domainWithoutSuffix
    : unicodeDomain;
  const brandSpoof = detectBrandTyposquatting(
    domainInfo.domainWithoutSuffix,
    unicodeLabel
  );

  if (brandSpoof) {
    score += 45;
    reasons.push(
      `Peniruan Merek Terdeteksi (${brandSpoof.brand.toUpperCase()} — ${brandSpoof.method}): Domain '${registrableDomain}' menyerupai merek resmi namun bukan domain asli.`
    );
  }

  // 14. Combo Penalty: Brand Impersonation / Typosquatting / Homoglyph + High-Risk TLD atau Keyword Umpan
  const hasBrandImpersonation = Boolean(brandSpoof) || isPunycode;
  const lureMatch = fullUrl.match(SENSITIVE_LURE_URL_REGEX);
  const hasSensitiveLureKeyword = Boolean(lureMatch);

  if (hasBrandImpersonation && (hasLowCostTld || hasSensitiveLureKeyword)) {
    const comboBonus = hasLowCostTld && hasSensitiveLureKeyword ? 25 : 20;
    score += comboBonus;

    const comboSignals: string[] = [];
    if (hasLowCostTld) comboSignals.push(`TLD berisiko (${tld})`);
    if (hasSensitiveLureKeyword && lureMatch) {
      comboSignals.push(`kata umpan '${lureMatch[1].toLowerCase()}'`);
    }

    reasons.push(
      `[BERBAHAYA] Kombinasi Phishing Kuat (+${comboBonus}): Peniruan merek/homoglyph dikombinasikan dengan ${comboSignals.join(" dan ")}. Pola ini sangat identik dengan situs pencurian akun atau penipuan.`
    );
  }

  score = Math.max(0, Math.min(100, score));
  const { riskLevel } = classifyRiskScore(score);

  if (reasons.length === 0) {
    reasons.push(
      "Tidak ada indikator mencurigakan yang ditemukan secara langsung pada struktur URL."
    );
  }

  return {
    score,
    riskLevel,
    isTrusted: false,
    reasons,
    extractedFeatures: features,
  };
}
