"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { ShieldAlert, Search, FileText } from "lucide-react";
import UrlChecker from "@/components/dashboard/UrlChecker";
import ChatAnalyzer from "@/components/dashboard/ChatAnalyzer";
import OcrAnalyzer from "@/components/dashboard/OcrAnalyzer";
import { cn } from "@/lib/utils";

type Tab = "chat" | "url" | "ocr";

export default function Dashboard() {
  const [activeTab, setActiveTab] = useState<Tab>("chat");

  const tabs = [
    { id: "chat" as Tab, label: "Chat Analyzer", icon: <ShieldAlert className="w-5 h-5" /> },
    { id: "url" as Tab, label: "URL Checker", icon: <Search className="w-5 h-5" /> },
    { id: "ocr" as Tab, label: "Screenshot & Struk", icon: <FileText className="w-5 h-5" /> },
  ];

  return (
    <div className="min-h-screen pt-24 sm:pt-28 pb-12 px-4 relative overflow-x-hidden">
      <div className="absolute top-20 left-1/2 -translate-x-1/2 sm:left-20 sm:translate-x-0 w-[300px] sm:w-[400px] h-[300px] sm:h-[400px] bg-emerald-500/10 rounded-full blur-[100px] -z-10 pointer-events-none"></div>
      
      <div className="max-w-4xl mx-auto">
        <motion.div 
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center mb-8 sm:mb-10"
        >
          <h1 className="text-3xl sm:text-4xl font-bold font-outfit text-slate-900 dark:text-white mb-3 sm:mb-4 transition-colors duration-300">Dashboard <span className="text-cyber-green">Analisis</span></h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-gray-400 transition-colors duration-300">Pilih alat yang Anda butuhkan untuk memverifikasi keamanan tautan, percakapan, atau bukti transfer.</p>
        </motion.div>

        <div className="glass-card overflow-hidden">
          {/* Tabs Navigation */}
          <div className="flex flex-col sm:flex-row border-b border-glass-border">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "flex-1 flex items-center justify-center gap-2 py-3.5 sm:py-4 px-4 sm:px-6 text-sm font-medium transition-colors relative",
                  activeTab === tab.id 
                    ? "text-slate-900 dark:text-white bg-slate-200/50 dark:bg-white/5" 
                    : "text-slate-600 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-white/5"
                )}
              >
                {tab.icon}
                {tab.label}
                {activeTab === tab.id && (
                  <motion.div 
                    layoutId="activeTabIndicator"
                    className="absolute bottom-0 left-0 right-0 h-0.5 bg-cyber-green"
                  />
                )}
              </button>
            ))}
          </div>

          {/* Tab Content */}
          <div className="relative p-4 sm:p-6 md:p-8 min-h-[400px]">
            {activeTab === "chat" && (
              <motion.div initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }}>
                <ChatAnalyzer />
              </motion.div>
            )}
            
            {activeTab === "url" && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
                <UrlChecker />
              </motion.div>
            )}
            
            {activeTab === "ocr" && (
              <motion.div initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }}>
                <OcrAnalyzer />
              </motion.div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
