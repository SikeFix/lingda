import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { get } from "../api";
import { useI18n } from "../i18n";
import { useSession } from "../session";

/** 全站（官网、开发者文档、企业控制台非工作台页面）挂载实例配置的支持客服浮窗，并自动绑定登录账号身份 */
export function OfficialSupportWidget({ channel }: { channel: string }) {
  const { pathname } = useLocation();
  const { me } = useSession();
  const { lang } = useI18n();
  const langRef = useRef(lang);
  langRef.current = lang;
  const identifiedUidRef = useRef<string | null>(null);
  const pendingUserRef = useRef<Record<string, any> | null>(null);

  const shouldHide =
    pathname === "/desk" ||
    pathname.startsWith("/desk/") ||
    /^\/t\/[^/]+\/desk(\/|$)/.test(pathname) ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/onboarding") ||
    pathname.startsWith("/invite") ||
    pathname.startsWith("/c/");

  useEffect(() => {
    const w = window as any;
    const selector = `script[data-channel="${channel}"]`;

    if (shouldHide) {
      w.__lingdaOfficialActive = false;
      w.LingDa?.hide?.();
      w.LingDa?.close?.();
      const btn = document.querySelector<HTMLElement>(".ld-w-btn");
      if (btn) btn.style.display = "none";
      const tip = document.querySelector<HTMLElement>(".ld-w-tip");
      if (tip) tip.style.display = "none";
      return;
    }

    w.__lingdaOfficialActive = true;
    const syncUi = () => {
      if (!w.__lingdaOfficialActive) {
        w.LingDa?.hide?.();
        return;
      }
      w.LingDa?.show?.();
      w.LingDa?.setLang?.(langRef.current);
      const btn = document.querySelector<HTMLElement>(".ld-w-btn");
      if (btn) btn.style.display = "flex";
      if (pendingUserRef.current) {
        w.LingDa?.identify?.(pendingUserRef.current);
      }
    };

    if (!document.querySelector(selector)) {
      const s = document.createElement("script");
      s.src = "/widget.js";
      s.dataset.channel = channel;
      s.dataset.lang = langRef.current;
      s.async = true;
      s.onload = syncUi;
      document.body.appendChild(s);
    } else {
      syncUi();
    }
  }, [shouldHide, channel]);

  useEffect(() => {
    if (shouldHide) return;
    (window as any).LingDa?.setLang?.(lang);
  }, [lang, shouldHide]);

  useEffect(() => {
    const uid = me?.user?.id;
    if (!uid || shouldHide) return;
    if (identifiedUidRef.current === uid && pendingUserRef.current) {
      (window as any).LingDa?.identify?.(pendingUserRef.current);
      return;
    }
    let cancelled = false;
    get<{ user: Record<string, any> }>("/me/support-identity")
      .then((res) => {
        if (cancelled || !res?.user) return;
        identifiedUidRef.current = uid;
        pendingUserRef.current = res.user;
        (window as any).LingDa?.identify?.(res.user);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [me?.user?.id, shouldHide]);

  return null;
}
