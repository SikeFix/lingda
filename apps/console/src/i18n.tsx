import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { GlobalOutlined } from "@ant-design/icons";
import { Button, Tooltip } from "antd";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";
import "dayjs/locale/en";

export type UiLang = "zh-CN" | "en";

const STORAGE_KEY = "lingda_console_lang";

function detectInitialLang(): UiLang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "en" || saved === "zh-CN") return saved;
  } catch {
    /* ignore */
  }
  if (typeof navigator !== "undefined") {
    return navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
  }
  return "zh-CN";
}

type I18nCtx = {
  lang: UiLang;
  isEn: boolean;
  setLang: (next: UiLang) => void;
  toggleLang: () => void;
  t: (zh: string, en: string) => string;
};

const I18nContext = createContext<I18nCtx>({
  lang: "zh-CN",
  isEn: false,
  setLang: () => {},
  toggleLang: () => {},
  t: (zh) => zh,
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<UiLang>(detectInitialLang);

  useEffect(() => {
    dayjs.locale(lang === "en" ? "en" : "zh-cn");
    if (typeof document !== "undefined") {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const setLang = (next: UiLang) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  };

  const value = useMemo<I18nCtx>(
    () => ({
      lang,
      isEn: lang === "en",
      setLang,
      toggleLang: () => setLang(lang === "en" ? "zh-CN" : "en"),
      t: (zh, en) => (lang === "en" ? en : zh),
    }),
    [lang],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

/** 轻量顶栏语言切换按钮（中文 / EN） */
export function LangSwitch({ size = "small", style }: { size?: "small" | "middle"; style?: React.CSSProperties }) {
  const { lang, toggleLang, t } = useI18n();
  return (
    <Tooltip title={t("切换界面语言 (中文 / English)", "Switch language (中文 / English)")}>
      <Button size={size} icon={<GlobalOutlined />} onClick={toggleLang} style={style}>
        {lang === "en" ? "中文" : "EN"}
      </Button>
    </Tooltip>
  );
}
