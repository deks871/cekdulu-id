export interface BehavioralResult {
  score: number;
  patterns: string[];
}

/**
 * Normalizes text for analysis
 */
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[@4]/g, "a")
    .replace(/[3]/g, "e")
    .replace(/[1!|]/g, "i")
    .replace(/[0]/g, "o")
    .replace(/[5$]/g, "s")
    .replace(/[^\w\s.,!?%-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Detects structural intent concepts rather than just plain keywords.
 */
export function detectBehavioralPatterns(rawText: string): BehavioralResult {
  const text = normalizeText(rawText);
  let baseScore = 0;
  let comboScore = 0;
  const patterns: string[] = [];
  const intents = new Set<string>();

  // ---------------------------------------------------------
  // CONTEXT: Urgency / Scarcity & Casual Past Transfer Check
  // ---------------------------------------------------------
  const hasUrgency =
    /\b(segera|sekarang|hari ini|terbatas|hangus|diblokir|kadaluarsa|sebelum|batas waktu|cepat|ditutup|selamanya|slot terbatas|kuota terbatas)\b/.test(
      text
    );

  const hasPastTransferConfirmation =
    /\b(udah|sudah|telah|barusan|baru\s*(saja|aja)|lunas|berhasil)\s+(di)?(transfer|trf|tf|bayar|kirim)\b/.test(
      text
    );
  const hasImperativeTransferRequest =
    /\b(tolong|mohon|segera|harap|wajib|silakan|silahkan|harus|minta)\s+(di)?(transfer|trf|tf|bayar|kirim)\b/.test(
      text
    );
  const hasSuspiciousLinkOrAccount =
    /(https?:\/\/|www\.|bit\.ly|s\.id|\bke\s+rekening\b|\bno\.?\s*rek\b|\bnomor\s+rekening\b|\bbiaya\s*(admin|denda|pajak)\b)/.test(
      text
    );

  const isCasualPastTransfer =
    hasPastTransferConfirmation &&
    !hasImperativeTransferRequest &&
    !hasSuspiciousLinkOrAccount &&
    !hasUrgency;

  // ---------------------------------------------------------
  // CONCEPT: Reward Pattern (Benefit Claim + Selection Claim)
  // ---------------------------------------------------------
  const hasExplicitReward =
    /\b(hadiah|bonus|keuntungan|gratis|undian|giveaway|promo|diskon|profit|cuan)\b/.test(
      text
    );
  const hasMoneyMention = /\b(uang|saldo|rp)\b/.test(text);
  const hasBenefit =
    hasExplicitReward || (hasMoneyMention && !isCasualPastTransfer);
  const hasSelection =
    /\b(terpilih|khusus|pemenang|eksklusif|spesial|selamat|dipilih|menang)\b/.test(
      text
    );

  if (hasBenefit && hasSelection) {
    intents.add("RewardPattern");
    baseScore += 10;
    patterns.push("Klaim Hadiah & Seleksi Eksklusif");
  } else if (hasBenefit || hasSelection) {
    baseScore += 5;
    patterns.push(hasBenefit ? "Klaim Keuntungan" : "Klaim Eksklusivitas");
  }

  // ---------------------------------------------------------
  // CONCEPT: Investment / VIP Group Pattern
  // ---------------------------------------------------------
  const hasInvestmentClaim =
    /\b(vip|investasi|kripto|crypto|trading|profit|cuan|titip dana|mentor trading|bagi hasil|saham|forex)\b/.test(
      text
    );
  if (hasInvestmentClaim) {
    intents.add("InvestmentPattern");
    baseScore += 15;
    patterns.push("Penawaran Investasi / Grup VIP Berisiko");
  }

  // ---------------------------------------------------------
  // CONCEPT: Authority Pattern (Borrowed Credibility)
  // ---------------------------------------------------------
  const hasAuthority =
    /\b(raffi ahmad|nagita|baim wong|bank|pajak|bea cukai|polisi|kepolisian|kominfo|komdigi|customer service|cs|admin resmi|whatsapp resmi|shopee|tokopedia|gojek|dana|ovo|tiktok resmi|telkomsel)\b/.test(
      text
    );
  if (hasAuthority) {
    intents.add("AuthorityPattern");
    baseScore += 10;
    patterns.push("Mencatut Nama Otoritas/Tokoh Publik");
  }

  // ---------------------------------------------------------
  // CONCEPT: Action Pattern (Driving user behavior)
  // ---------------------------------------------------------
  const hasGroupJoinOrClick =
    /\b(gabung|join|klik|tautan|link|kunjungi|daftar|masuk ke)\b/.test(text);
  const hasGeneralAction =
    hasGroupJoinOrClick ||
    /\b(hubungi|balas|buka|login|verifikasi|bantu|klaim|kirimkan)\b/.test(text);
  const hasTransferAction =
    /\b(transfer|trf|bayar|kirim)\b/.test(text) && !isCasualPastTransfer;

  if (hasGeneralAction || hasTransferAction) {
    intents.add("ActionPattern");
    baseScore += 10;
    patterns.push("Mendesak Tindakan (Klik/Hubungi/Gabung/Transfer)");
  }

  // ---------------------------------------------------------
  // CONCEPT: Information Gathering Pattern (Extraction intent)
  // ---------------------------------------------------------
  const hasInfoReq =
    /\b(ktp|pin|password|sandi|otp|kode|data diri|rekening|akun|verifikasi data|nomor kartu|cvv)\b/.test(
      text
    );
  if (hasInfoReq) {
    intents.add("InformationGatheringPattern");
    baseScore += 15;
    patterns.push("Permintaan Informasi Sensitif");
  }

  // ---------------------------------------------------------
  // CONCEPT: Social Engineering Pattern (Urgency/Scarcity)
  // ---------------------------------------------------------
  if (hasUrgency) {
    intents.add("SocialEngineeringPattern");
    baseScore += 10;
    patterns.push("Manipulasi Emosi (Urgensi/Kelangkaan)");
  }

  // ---------------------------------------------------------
  // COMBO SCORING (Mutually Exclusive Tiers for Reward + Action + Authority)
  // ---------------------------------------------------------
  const hasPattern = (p: string) => intents.has(p);

  if (
    hasPattern("AuthorityPattern") &&
    hasPattern("RewardPattern") &&
    hasPattern("ActionPattern") &&
    hasPattern("InformationGatheringPattern")
  ) {
    comboScore += 35;
    patterns.push(
      "[SANGAT BERBAHAYA] Otoritas Palsu + Iming Hadiah + Desakan Aksi + Curi Data"
    );
  } else if (
    hasPattern("AuthorityPattern") &&
    hasPattern("RewardPattern") &&
    hasPattern("ActionPattern")
  ) {
    comboScore += 25;
    patterns.push(
      "[BERBAHAYA] Otoritas Palsu + Iming Hadiah + Desakan Aksi"
    );
  } else if (hasPattern("AuthorityPattern") && hasPattern("RewardPattern")) {
    comboScore += 15;
    patterns.push("Pola Umum Penipuan: Otoritas Palsu + Iming Hadiah");
  } else if (hasPattern("RewardPattern") && hasPattern("ActionPattern")) {
    comboScore += 15;
    patterns.push("Pola Umum Penipuan: Iming Hadiah + Desakan Aksi");
  }

  // Combo: Exclusivity / Investment + Urgency / Scarcity + Group Join / Click
  const hasExclusivityOrInvestment =
    hasSelection || hasPattern("InvestmentPattern");
  if (
    hasExclusivityOrInvestment &&
    hasPattern("SocialEngineeringPattern") &&
    hasGroupJoinOrClick
  ) {
    comboScore += 30;
    patterns.push(
      "[BERBAHAYA] Modus Investasi/Eksklusivitas + Urgensi Kelangkaan + Ajakan Gabung/Klik"
    );
  }

  // Additional standalone combo: Urgency + Info Gathering
  if (
    hasPattern("SocialEngineeringPattern") &&
    hasPattern("InformationGatheringPattern")
  ) {
    comboScore += 20;
    patterns.push("[BERBAHAYA] Urgensi + Permintaan Data Sensitif");
  }

  const finalScore = Math.min(60, baseScore + comboScore);

  return {
    score: finalScore,
    patterns,
  };
}
