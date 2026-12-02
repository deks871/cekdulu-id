import * as cheerio from "cheerio";

export interface ContentAnalysisContext {
  isUntrustedDomain?: boolean;
  isNewDomain?: boolean;
  hasUrlRiskSignals?: boolean;
}

export interface PageSummary {
  title: string;
  metaDescription: string;
  bodySnippet: string;
  hasLoginForm: boolean;
  hasSensitiveInputs: boolean;
}

export interface ContentAnalysisResult {
  score: number;
  reasons: string[];
  summary: PageSummary;
}

// Strict word-boundary regexes (case-insensitive) to eliminate substring false positives
const URGENT_REGEX =
  /\b(segera|cepat|waktu terbatas|hari ini|sekarang juga|batas waktu|jangan lewatkan|akan diblokir|diblokir sementara|ditangguhkan)\b/gi;

const GIVEAWAY_REGEX =
  /\b(selamat|anda memenangkan|hadiah|undian|klaim bonus|uang tunai|giveaway|pemenang|tebus murah)\b/gi;

const GOV_ASSISTANCE_REGEX =
  /\b(bantuan sosial|bansos|prakerja|subsidi|kompensasi|kemenkeu|kominfo|komdigi|bantuan langsung tunai|blt|bpjs)\b/gi;

const GOV_INSTITUTION_REGEX =
  /\b(kemenkominfo|komdigi|kemenkes|kementerian|pemerintah ri)\b/i;

const BANKING_REGEX =
  /\b(bca|mandiri|bni|bri|bsi|btn|klikbca|livin|cimb|danamon|permata|seabank|dana|ovo|gopay|shopeepay)\b/gi;

const PERSONAL_INFO_REGEX =
  /\b(nik|nomor ktp|no\.?\s*ktp|kartu keluarga|kata sandi|kode otp|kode verifikasi|nomor rekening|no\.?\s*rekening|cvv)\b/gi;

const FAKE_VERIFICATION_REGEX =
  /\b(verifikasi data anda|konfirmasi identitas|verifikasi akun|konfirmasi data|perbarui data rekening)\b/gi;

// Input attribute regexes with word boundaries (so "shipping" != "pin", "unik" != "nik")
const PAYMENT_INPUT_REGEX =
  /\b(card|credit.?card|card.?number|cc.?num|rekening|no.?rek|cvv|cvc)\b/i;
const ID_INPUT_REGEX = /\b(ktp|nik|no.?ktp|identity.?number)\b/i;
const PHONE_INPUT_REGEX = /\b(phone|no.?hp|hp|whatsapp|wa|telp|telepon)\b/i;
const OTP_PIN_INPUT_REGEX =
  /\b(otp|pin|m.?pin|kode.?otp|kode.?verifikasi|passcode)\b/i;

function getInputDescriptor(
  $: cheerio.CheerioAPI,
  el: Parameters<cheerio.CheerioAPI>[0]
): string {
  const $el = $(el);
  return [
    $el.attr("name"),
    $el.attr("id"),
    $el.attr("placeholder"),
    $el.attr("aria-label"),
    $el.attr("autocomplete"),
  ]
    .filter(Boolean)
    .join(" ");
}

function countUniqueMatches(regex: RegExp, text: string): number {
  const matches = text.match(regex);
  if (!matches) return 0;
  return new Set(matches.map((m) => m.toLowerCase().trim())).size;
}

export function analyzeContent(
  html: string,
  context: ContentAnalysisContext = {}
): ContentAnalysisResult {
  let score = 0;
  const reasons: string[] = [];

  const $ = cheerio.load(html);

  const rawTitle = $("title").text().trim();
  const rawMetaDesc = $("meta[name='description']").attr("content")?.trim() || "";
  const title = rawTitle.toLowerCase();
  const metaDesc = rawMetaDesc.toLowerCase();

  // Remove script, style, and noscript tags before extracting visible text
  $("script, style, noscript").remove();
  const bodyText = $("body").text().replace(/\s+/g, " ").trim();
  const allText = `${title} ${metaDesc} ${bodyText.toLowerCase()}`;

  const forms = $("form");
  const passwordInputs = $("input[type='password']");
  const metaRefresh = $("meta[http-equiv='refresh']");
  const allInputs = $("input").toArray();

  const hasLoginForm = forms.length > 0 && passwordInputs.length > 0;

  let hasPaymentInput = false;
  let hasIdInput = false;
  let hasPhoneInput = false;
  let hasOtpPinInput = false;

  for (const inputEl of allInputs) {
    const desc = getInputDescriptor($, inputEl);
    if (!desc) continue;
    if (PAYMENT_INPUT_REGEX.test(desc)) hasPaymentInput = true;
    if (ID_INPUT_REGEX.test(desc)) hasIdInput = true;
    if (PHONE_INPUT_REGEX.test(desc)) hasPhoneInput = true;
    if (OTP_PIN_INPUT_REGEX.test(desc)) hasOtpPinInput = true;
  }

  const urgentHits = countUniqueMatches(URGENT_REGEX, allText);
  const giveawayHits = countUniqueMatches(GIVEAWAY_REGEX, allText);
  const govHits = countUniqueMatches(GOV_ASSISTANCE_REGEX, allText);
  const bankHits = countUniqueMatches(BANKING_REGEX, allText);
  const fakeVerifHits = countUniqueMatches(FAKE_VERIFICATION_REGEX, allText);
  const personalInfoTextHits = countUniqueMatches(PERSONAL_INFO_REGEX, allText);

  const hasPhishingTextCues =
    urgentHits > 0 || giveawayHits > 0 || fakeVerifHits > 0 || govHits > 0;
  const hasHighRiskContext = Boolean(
    context.isUntrustedDomain ||
      context.isNewDomain ||
      context.hasUrlRiskSignals ||
      hasPhishingTextCues
  );

  // 1. Login Form & Bank/E-wallet Impersonation
  if (hasLoginForm) {
    if (bankHits > 0 && (context.isUntrustedDomain || context.isNewDomain || context.hasUrlRiskSignals)) {
      score += 55;
      reasons.push(
        "Indikasi Peniruan Bank / Layanan Keuangan: Halaman memiliki formulir login yang mencatut merek keuangan di atas domain tidak resmi."
      );
    } else if (hasHighRiskContext) {
      score += 30;
      reasons.push(
        "Formulir Login pada Konteks Berisiko: Halaman meminta kata sandi disertai sinyal risiko pada domain atau isi halaman."
      );
    } else {
      // Situs bisnis/komunitas sah wajar punya form login; jangan jadikan penentu penipuan
      score += 5;
    }
  }

  // 2. Meta Refresh Redirect
  if (metaRefresh.length > 0) {
    score += 20;
    reasons.push(
      "Pengalihan Otomatis (Meta Refresh): Halaman diatur mengalihkan pengunjung secara otomatis."
    );
  }

  // 3. Payment / Card / Bank Account Inputs
  if (hasPaymentInput) {
    const pts = hasHighRiskContext ? 45 : 20;
    score += pts;
    reasons.push(
      "Permintaan Data Keuangan: Terdeteksi kolom formulir yang meminta nomor kartu, CVV, atau rekening bank."
    );
  }

  // 4. Identity / KTP / NIK Requests
  const asksIdentityText = /\b(nomor ktp|no\.?\s*ktp|kartu keluarga|nik)\b/i.test(allText);
  if (hasIdInput || (asksIdentityText && (forms.length > 0 || hasHighRiskContext))) {
    const pts = hasHighRiskContext ? 40 : 15;
    score += pts;
    reasons.push(
      "Permintaan Identitas Pribadi (KTP/NIK): Situs menyebut atau meminta data NIK/KTP."
    );
  }

  // 5. Phone / WhatsApp Input
  if (hasPhoneInput && hasHighRiskContext) {
    score += 10;
    reasons.push(
      "Pengumpulan Nomor Telepon/WhatsApp pada halaman yang memiliki indikator mencurigakan."
    );
  }

  // 6. OTP / PIN Requests
  const asksOtpText = /\b(kode otp|kode verifikasi|pin transaksi|pin atm)\b/i.test(allText);
  if (hasOtpPinInput || asksOtpText) {
    const pts = hasHighRiskContext ? 55 : 25;
    score += pts;
    reasons.push(
      "Permintaan OTP/PIN Terdeteksi: Halaman meminta atau menyebut kode OTP/PIN rahasia. Lembaga resmi tidak pernah meminta OTP lewat tautan tak dikenal."
    );
  }

  // 7. Urgent Action Language
  if (urgentHits > 0) {
    score += 20;
    reasons.push(
      "Bahasa Mendesak/Ancaman: Menggunakan kalimat urgensi seperti batas waktu atau ancaman pemblokiran untuk memicu kepanikan."
    );
  }

  // 8. Fake Verification
  if (fakeVerifHits > 0) {
    score += 30;
    reasons.push(
      "Verifikasi Palsu: Meminta konfirmasi identitas atau pembaruan data akun/rekening."
    );
  }

  // 9. Giveaway / Rewards Scams
  if (giveawayHits > 0) {
    score += 35;
    reasons.push(
      "Janji Hadiah/Undian: Konten menjanjikan hadiah, undian, atau uang tunai yang umum dipakai sebagai umpan phishing."
    );
  }

  // 10. Government / Bansos Impersonation (non-.go.id)
  if (govHits > 0) {
    score += 35;
    reasons.push(
      "Indikasi Penipuan Bansos/Program Pemerintah: Membahas bantuan sosial atau subsidi di luar domain resmi pemerintah."
    );

    if (GOV_INSTITUTION_REGEX.test(allText)) {
      score += 15;
      reasons.push(
        "Pencatutan Nama Instansi: Halaman menyebut nama kementerian atau lembaga pemerintah."
      );
    }
  }

  // Bonus context check when personal info text + suspicious cues appear together
  if (personalInfoTextHits >= 2 && hasHighRiskContext && score < 50) {
    score += 15;
  }

  score = Math.max(0, Math.min(100, score));

  if (reasons.length === 0) {
    reasons.push(
      "Tidak ada pola berbahaya yang terdeteksi secara langsung pada konten teks halaman."
    );
  }

  const hasSensitiveInputs =
    hasPaymentInput || hasIdInput || hasOtpPinInput;

  return {
    score,
    reasons,
    summary: {
      title: rawTitle.slice(0, 160),
      metaDescription: rawMetaDesc.slice(0, 250),
      bodySnippet: bodyText.slice(0, 800),
      hasLoginForm,
      hasSensitiveInputs,
    },
  };
}
