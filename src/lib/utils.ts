import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export type RiskLabel =
  | "RELATIF AMAN"
  | "PERLU DIWASPADAI"
  | "PENIPUAN SANGAT MUNGKIN";

export type RiskLevel = "Rendah" | "Sedang" | "Tinggi";

export function classifyRiskScore(score: number): {
  label: RiskLabel;
  riskLevel: RiskLevel;
  colorClass: string;
} {
  if (score <= 30) {
    return {
      label: "RELATIF AMAN",
      riskLevel: "Rendah",
      colorClass: "text-cyber-green",
    };
  }
  if (score <= 70) {
    return {
      label: "PERLU DIWASPADAI",
      riskLevel: "Sedang",
      colorClass: "text-cyber-yellow",
    };
  }
  return {
    label: "PENIPUAN SANGAT MUNGKIN",
    riskLevel: "Tinggi",
    colorClass: "text-cyber-red",
  };
}

export function getScoreColor(score: number): string {
  return classifyRiskScore(score).colorClass;
}

export function getScoreLabel(score: number): RiskLabel {
  return classifyRiskScore(score).label;
}
