/** 访客聊天页（/c/:channelKey），浮窗 iframe 与独立页共用 */
(function () {
  const key = location.pathname.split("/").filter(Boolean)[1] ?? "";
  const qs = new URLSearchParams(location.search);
  const embed = qs.get("embed") === "1";
  const hostFrom = qs.get("from") || (embed ? "" : location.href);
  const hostTitle = qs.get("pt") || (embed ? "" : document.title);
  const hostScreen = qs.get("scr") || (typeof screen !== "undefined" ? `${screen.width}x${screen.height}` : "");
  const hostTz =
    qs.get("tz") ||
    (() => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
      } catch {
        return "";
      }
    })();

  type Lang = "zh-CN" | "zh-TW" | "en" | "ja" | "ko";
  const normalizeLang = (raw?: string | null): Lang => {
    const s = String(raw ?? "").trim().toLowerCase();
    if (!s) return "zh-CN";
    if (s.startsWith("zh")) {
      return /-(tw|hk|mo|hant)/.test(s) ? "zh-TW" : "zh-CN";
    }
    if (s.startsWith("ja")) return "ja";
    if (s.startsWith("ko")) return "ko";
    return "en";
  };

  const I18N: Record<
    Lang,
    {
      onlineSub: string;
      pendingSub: string;
      humanSub: string;
      humanAgent: string;
      handoff: string;
      handoffBusy: string;
      handoffTitle: string;
      newChatTitle: string;
      expandTitle: string;
      restoreTitle: string;
      langTitle: string;
      imgTitle: string;
      placeholder: string;
      poweredPrefix: string;
      brandName: string;
      poweredSuffix: string;
      brandTitle: string;
      copy: string;
      copied: string;
      helpful: string;
      notHelpful: string;
      reasons: [string, string, string];
      feedbackThanks: string;
      alreadyFeedback: string;
      kbSearching: string;
      toolSearching: string;
      csatTitle: string;
      csatTags: [string, string, string, string];
      csatPlaceholder: string;
      csatSubmit: string;
      csatSubmitting: string;
      csatDone: string;
      sendFailed: string;
      netErr: string;
      handoffOk: string;
      handoffFail: string;
      imgTooLarge: string;
      imgFail: string;
      imgReady: string;
      unavailable: string;
      connectFail: string;
    }
  > = {
    "zh-CN": {
      onlineSub: "在线 · 通常几秒内回复",
      pendingSub: "等待人工接入 · AI 持续为您服务",
      humanSub: "人工客服{name} 接待中",
      humanAgent: "人工客服",
      handoff: "转人工",
      handoffBusy: "转接中…",
      handoffTitle: "申请人工客服接待",
      newChatTitle: "开启新对话",
      expandTitle: "放大窗口",
      restoreTitle: "还原窗口",
      langTitle: "切换语言 / Language",
      imgTitle: "发送图片（支持 Ctrl+V 粘贴截图）",
      placeholder: "输入问题或粘贴截图，Enter 发送",
      poweredPrefix: "由",
      brandName: "灵答",
      poweredSuffix: "提供支持",
      brandTitle: "访问 灵答 LingDa 官网",
      copy: "复制",
      copied: "已复制",
      helpful: "有帮助",
      notHelpful: "没有帮助",
      reasons: ["回答不准确", "未解决问题", "需要人工"],
      feedbackThanks: "感谢反馈：",
      alreadyFeedback: "已反馈：",
      kbSearching: "正在检索知识库…",
      toolSearching: "正在查询资料…",
      csatTitle: "请对本次客服服务进行满意度评价",
      csatTags: ["专业高效", "态度友好", "响应及时", "待改进"],
      csatPlaceholder: "可填写具体建议（选填）",
      csatSubmit: "提交评价",
      csatSubmitting: "提交中…",
      csatDone: "感谢您的评价：",
      sendFailed: "发送失败",
      netErr: "网络异常，请重试",
      handoffOk: "已为您转接人工客服，请稍候",
      handoffFail: "转人工请求失败，请稍后重试",
      imgTooLarge: "图片大小需在 5MB 以内",
      imgFail: "图片上传失败",
      imgReady: "已准备发送截图",
      unavailable: "客服暂不可用",
      connectFail: "连接失败",
    },
    "zh-TW": {
      onlineSub: "線上 · 通常數秒內回覆",
      pendingSub: "等待人工接入 · AI 持續為您服務",
      humanSub: "人工客服{name} 接待中",
      humanAgent: "人工客服",
      handoff: "轉人工",
      handoffBusy: "轉接中…",
      handoffTitle: "申請人工客服接待",
      newChatTitle: "開啟新對話",
      expandTitle: "放大視窗",
      restoreTitle: "還原視窗",
      langTitle: "切換語言 / Language",
      imgTitle: "傳送圖片（支援 Ctrl+V 貼上截圖）",
      placeholder: "輸入問題或貼上截圖，Enter 傳送",
      poweredPrefix: "由",
      brandName: "靈答",
      poweredSuffix: "提供支援",
      brandTitle: "造訪 靈答 LingDa 官網",
      copy: "複製",
      copied: "已複製",
      helpful: "有幫助",
      notHelpful: "沒有幫助",
      reasons: ["回答不準確", "未解決問題", "需要人工"],
      feedbackThanks: "感謝回饋：",
      alreadyFeedback: "已回饋：",
      kbSearching: "正在檢索知識庫…",
      toolSearching: "正在查詢資料…",
      csatTitle: "請對本次客服服務進行滿意度評價",
      csatTags: ["專業高效", "態度親切", "回應及時", "待改進"],
      csatPlaceholder: "可填寫具體建議（選填）",
      csatSubmit: "提交評價",
      csatSubmitting: "提交中…",
      csatDone: "感謝您的評價：",
      sendFailed: "傳送失敗",
      netErr: "網路異常，請重試",
      handoffOk: "已為您轉接人工客服，請稍候",
      handoffFail: "轉人工請求失敗，請稍後重試",
      imgTooLarge: "圖片大小需在 5MB 以內",
      imgFail: "圖片上傳失敗",
      imgReady: "已準備傳送截圖",
      unavailable: "客服暫不可用",
      connectFail: "連線失敗",
    },
    en: {
      onlineSub: "Online · Typically replies in seconds",
      pendingSub: "Waiting for agent · AI continues assisting",
      humanSub: "Live agent{name} connected",
      humanAgent: "Support Agent",
      handoff: "Human",
      handoffBusy: "Routing…",
      handoffTitle: "Request human support",
      newChatTitle: "New conversation",
      expandTitle: "Expand window",
      restoreTitle: "Restore window",
      langTitle: "Switch language",
      imgTitle: "Send image (Ctrl+V paste supported)",
      placeholder: "Ask a question or paste an image, Enter to send",
      poweredPrefix: "Powered by",
      brandName: "LingDa",
      poweredSuffix: "",
      brandTitle: "Visit LingDa Official Website",
      copy: "Copy",
      copied: "Copied",
      helpful: "Helpful",
      notHelpful: "Not helpful",
      reasons: ["Inaccurate", "Unresolved", "Need human"],
      feedbackThanks: "Thanks for your feedback: ",
      alreadyFeedback: "Feedback: ",
      kbSearching: "Searching knowledge base…",
      toolSearching: "Fetching info…",
      csatTitle: "Rate your support experience",
      csatTags: ["Professional", "Friendly", "Fast reply", "Needs work"],
      csatPlaceholder: "Optional comments",
      csatSubmit: "Submit rating",
      csatSubmitting: "Submitting…",
      csatDone: "Thanks for your rating: ",
      sendFailed: "Failed to send",
      netErr: "Network error, please retry",
      handoffOk: "Transferred to human support, please wait",
      handoffFail: "Handoff failed, please retry",
      imgTooLarge: "Image must be under 5MB",
      imgFail: "Image upload failed",
      imgReady: "Screenshot ready",
      unavailable: "Support unavailable",
      connectFail: "Connection failed",
    },
    ja: {
      onlineSub: "オンライン · 通常数秒で返信",
      pendingSub: "担当者接続待ち · AI が継続対応中",
      humanSub: "担当者{name} が対応中",
      humanAgent: "サポート担当",
      handoff: "有人対応",
      handoffBusy: "接続中…",
      handoffTitle: "有人サポートを依頼",
      newChatTitle: "新しい会話",
      expandTitle: "拡大",
      restoreTitle: "元に戻す",
      langTitle: "言語を切り替え",
      imgTitle: "画像を送信（Ctrl+V 貼り付け対応）",
      placeholder: "質問を入力または画像を貼り付け、Enter で送信",
      poweredPrefix: "Powered by",
      brandName: "LingDa",
      poweredSuffix: "",
      brandTitle: "LingDa 公式サイトへ",
      copy: "コピー",
      copied: "コピー済み",
      helpful: "役に立った",
      notHelpful: "役に立たない",
      reasons: ["回答が不正確", "解決しない", "有人希望"],
      feedbackThanks: "フィードバック感謝：",
      alreadyFeedback: "送信済み：",
      kbSearching: "ナレッジ検索中…",
      toolSearching: "情報照会中…",
      csatTitle: "今回のサポートをご評価ください",
      csatTags: ["専門的", "丁寧", "迅速", "改善希望"],
      csatPlaceholder: "ご意見（任意）",
      csatSubmit: "評価を送信",
      csatSubmitting: "送信中…",
      csatDone: "ご評価ありがとうございます：",
      sendFailed: "送信に失敗しました",
      netErr: "通信エラー、再試行してください",
      handoffOk: "有人サポートにお繋ぎしています",
      handoffFail: "切り替えに失敗しました",
      imgTooLarge: "画像は 5MB 以内にしてください",
      imgFail: "画像のアップロードに失敗しました",
      imgReady: "送信準備完了",
      unavailable: "現在サポートを利用できません",
      connectFail: "接続に失敗しました",
    },
    ko: {
      onlineSub: "온라인 · 보통 몇 초 내 답변",
      pendingSub: "상담원 연결 대기 · AI가 계속 응대 중",
      humanSub: "상담원{name} 응대 중",
      humanAgent: "상담원",
      handoff: "상담원",
      handoffBusy: "연결 중…",
      handoffTitle: "상담원 연결 요청",
      newChatTitle: "새 대화 시작",
      expandTitle: "창 확대",
      restoreTitle: "창 복원",
      langTitle: "언어 전환",
      imgTitle: "이미지 전송 (Ctrl+V 붙여넣기 지원)",
      placeholder: "질문을 입력하거나 이미지를 붙여넣고 Enter로 전송",
      poweredPrefix: "Powered by",
      brandName: "LingDa",
      poweredSuffix: "",
      brandTitle: "LingDa 공식 사이트 방문",
      copy: "복사",
      copied: "복사됨",
      helpful: "도움됨",
      notHelpful: "도움 안 됨",
      reasons: ["부정확함", "해결 안 됨", "상담원 필요"],
      feedbackThanks: "피드백 감사합니다: ",
      alreadyFeedback: "피드백: ",
      kbSearching: "지식 베이스 검색 중…",
      toolSearching: "정보 조회 중…",
      csatTitle: "이번 상담 서비스에 대한 만족도를 평가해주세요",
      csatTags: ["전문적임", "친절함", "빠른 응답", "개선 필요"],
      csatPlaceholder: "의견 입력 (선택)",
      csatSubmit: "평가 제출",
      csatSubmitting: "제출 중…",
      csatDone: "평가 감사합니다: ",
      sendFailed: "전송 실패",
      netErr: "네트워크 오류, 다시 시도해주세요",
      handoffOk: "상담원에게 연결되었습니다. 잠시만 기다려주세요",
      handoffFail: "상담원 연결 실패, 다시 시도해주세요",
      imgTooLarge: "이미지는 5MB 이하여야 합니다",
      imgFail: "이미지 업로드 실패",
      imgReady: "스크린샷 준비됨",
      unavailable: "현재 상담을 이용할 수 없습니다",
      connectFail: "연결 실패",
    },
  };

  const langStoreKey = `lingda_lang_${key}`;
  const pageHasExplicitLang = qs.get("plang") === "1" && Boolean(qs.get("lang"));
  let activeLang: Lang = normalizeLang(
    (pageHasExplicitLang ? qs.get("lang") : null) ||
      (() => {
        try {
          return localStorage.getItem(langStoreKey) || localStorage.getItem("lingda_lang");
        } catch {
          return null;
        }
      })() ||
      qs.get("lang") ||
      navigator.language,
  );
  const tr = () => I18N[activeLang];
  const storeKey = `lingda:${key}`;
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const list = $("list");
  const input = $<HTMLTextAreaElement>("input");
  const sendBtn = $<HTMLButtonElement>("send");
  const imgFile = $<HTMLInputElement>("imgFile");
  const imgBtn = $<HTMLButtonElement>("imgBtn");
  const pendingImgBar = $("pendingImg");
  const pendingImgThumb = $<HTMLImageElement>("pendingImgThumb");
  const pendingImgName = $("pendingImgName");
  const lightbox = $("lightbox");
  const lightboxImg = $<HTMLImageElement>("lightboxImg");

  let token: string | null = localStorage.getItem(storeKey);
  let lastId = 0;
  let busy = false;
  let uploading = false;
  let pendingImageUrl = "";
  let status = "ai";
  let identity: Record<string, any> | null = null;
  let pollTimer: number | undefined;
  let es: EventSource | null = null;
  let lastCfg: any = null;
  let welcomeBubbleEl: HTMLElement | null = null;
  let hasUserMsg = false;
  let agentName = "AI";
  let agentAvatar = "";
  let lastSender = "";
  let lastTimeMs = 0;
  let lastTimeEl: HTMLElement | null = null;
  let unread = 0;
  let isOpened = !embed;
  let expanded = false;
  let stickBottom = true;
  let chipsWrap: HTMLElement | null = null;
  let csatCardEl: HTMLElement | null = null;

  function localizedCfg() {
    const i18nMap = lastCfg?.appearance?.i18n ?? {};
    const ov = i18nMap[activeLang] || (!activeLang.startsWith("zh-") ? i18nMap["en"] : undefined) || {};
    return {
      title: ov.title || lastCfg?.appearance?.title || lastCfg?.name || "灵答客服",
      welcome: ov.welcome || lastCfg?.welcome || "",
      quickReplies: Array.isArray(ov.quickReplies) && ov.quickReplies.length ? ov.quickReplies : (lastCfg?.appearance?.quickReplies ?? []),
    };
  }

  const toParent = (msg: object) => embed && parent.postMessage({ source: "lingda-chat", ...msg }, "*");
  const expandSvg =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const shrinkSvg =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  if (embed) {
    $("close").style.display = "flex";
    $("close").onclick = () => toParent({ type: "close" });
    const expBtn = $("expand");
    expBtn.style.display = window.innerWidth >= 420 ? "flex" : "none";
    expBtn.onclick = () => {
      expanded = !expanded;
      expBtn.innerHTML = expanded ? shrinkSvg : expandSvg;
      expBtn.setAttribute("aria-label", expanded ? tr().restoreTitle : tr().expandTitle);
      expBtn.title = expanded ? tr().restoreTitle : tr().expandTitle;
      toParent({ type: "expand", expanded });
    };
  } else {
    document.body.classList.add("page");
  }
  list.addEventListener("scroll", () => {
    stickBottom = list.scrollHeight - list.scrollTop - list.clientHeight <= 100;
  });

  function darken(hex: string, ratio = 0.18) {
    const m = hex.trim().match(/^#?([0-9a-f]{6})$/i);
    if (!m) return "#3730a3";
    const n = parseInt(m[1], 16);
    const f = 1 - ratio;
    const r = Math.max(0, Math.round(((n >> 16) & 255) * f));
    const g = Math.max(0, Math.round(((n >> 8) & 255) * f));
    const b = Math.max(0, Math.round((n & 255) * f));
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
  }

  function esc(s: string) {
    return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  }

  function isSafeImgUrl(u: string) {
    return u.startsWith("/api/public/files/") || /^https?:\/\/[^)\s]+$/.test(u);
  }

  function inlineMd(s: string): string {
    const tokens: string[] = [];
    let out = s.replace(/`([^`]+)`/g, (_, code) => {
      tokens.push(`<code>${code}</code>`);
      return `\u0000C${tokens.length - 1}\u0000`;
    });
    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (all, alt, url) => {
      if (!isSafeImgUrl(url)) return all;
      tokens.push(`<img class="chat-img" src="${url}" alt="${alt || "图片"}" loading="lazy" />`);
      return `\u0000C${tokens.length - 1}\u0000`;
    });
    out = out
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/(^|[^"'>=])(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>')
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
    return out.replace(/\u0000C(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
  }

  function renderUserContent(raw: string): string {
    const escaped = esc(raw.replace(/\r\n/g, "\n"));
    return escaped
      .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (all, alt, url) =>
        isSafeImgUrl(url) ? `<img class="chat-img" src="${url}" alt="${alt || "图片"}" loading="lazy" />` : all,
      )
      .replace(/\n/g, "<br>");
  }

  /** 无依赖安全 Markdown 渲染：先整体转义，再解析代码块/标题/列表/行内样式 */
  function renderMarkdown(raw: string): string {
    const escaped = esc(raw.replace(/\r\n/g, "\n"));
    const blocks: string[] = [];
    const withPlaceholders = escaped.replace(/```[^\n]*\n([\s\S]*?)```/g, (_, code) => {
      blocks.push(`<pre><code>${code.replace(/\n$/, "")}</code></pre>`);
      return `\n\u0000B${blocks.length - 1}\u0000\n`;
    });

    const lines = withPlaceholders.split("\n");
    const html: string[] = [];
    let listTag: "ul" | "ol" | null = null;
    const closeList = () => {
      if (listTag) {
        html.push(`</${listTag}>`);
        listTag = null;
      }
    };

    const splitRow = (r: string) =>
      r
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((c) => c.trim());
    const sepRe = /^\s*\|?\s*:?-{2,}:?(?:\s*\|\s*:?-{2,}:?)*\s*\|?\s*$/;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const bm = line.match(/^\u0000B(\d+)\u0000$/);
      if (bm) {
        closeList();
        html.push(blocks[Number(bm[1])]);
        continue;
      }
      if (i + 1 < lines.length && line.includes("|") && sepRe.test(lines[i + 1])) {
        closeList();
        const headers = splitRow(line);
        i += 1;
        const bodyRows: string[][] = [];
        while (i + 1 < lines.length && lines[i + 1].includes("|") && lines[i + 1].trim() !== "") {
          i += 1;
          bodyRows.push(splitRow(lines[i]));
        }
        const ths = headers.map((h) => `<th>${inlineMd(h)}</th>`).join("");
        const trs = bodyRows
          .map((row) => `<tr>${headers.map((_, idx) => `<td>${inlineMd(row[idx] ?? "")}</td>`).join("")}</tr>`)
          .join("");
        html.push(`<div class="tbl-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`);
        continue;
      }
      const hm = line.match(/^(#{1,3})\s+(.+)$/);
      if (hm) {
        closeList();
        const lv = hm[1].length;
        html.push(`<h${lv}>${inlineMd(hm[2])}</h${lv}>`);
        continue;
      }
      const qm = line.match(/^&gt;\s?(.*)$/);
      if (qm) {
        closeList();
        html.push(`<blockquote>${inlineMd(qm[1])}</blockquote>`);
        continue;
      }
      if (/^---+$/.test(line.trim())) {
        closeList();
        html.push("<hr />");
        continue;
      }
      const ulm = line.match(/^[-*]\s+(.+)$/);
      if (ulm) {
        if (listTag !== "ul") {
          closeList();
          listTag = "ul";
          html.push("<ul>");
        }
        html.push(`<li>${inlineMd(ulm[1])}</li>`);
        continue;
      }
      const olm = line.match(/^\d+\.\s+(.+)$/);
      if (olm) {
        if (listTag !== "ol") {
          closeList();
          listTag = "ol";
          html.push("<ol>");
        }
        html.push(`<li>${inlineMd(olm[1])}</li>`);
        continue;
      }
      closeList();
      if (line.trim() === "") continue;
      html.push(`<p>${inlineMd(line)}</p>`);
    }
    closeList();
    return html.join("") || "<p></p>";
  }

  function fmtHHmm(ts: number) {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function scroll(force = false) {
    if (force || stickBottom) list.scrollTop = list.scrollHeight;
  }

  function addMsg(role: string, text: string, options: { who?: string; avatar?: string; createdAt?: string; typing?: boolean; animate?: boolean } = {}) {
    if (role === "system") {
      lastSender = "";
      const d = document.createElement("div");
      d.className = "sys";
      const sp = document.createElement("span");
      sp.textContent = text;
      d.appendChild(sp);
      list.appendChild(d);
      scroll();
      return d;
    }

    const cls = role === "user" ? "user" : role === "human_agent" ? "human" : "bot";
    const senderKey = cls + ":" + (options.who ?? "");
    const ts = options.createdAt ? Date.parse(options.createdAt) || Date.now() : Date.now();
    const merged = senderKey === lastSender && ts - lastTimeMs < 5 * 60 * 1000;

    const row = document.createElement("div");
    row.className = `row ${cls}${merged ? " merged" : ""}${options.animate ? " anim" : ""}`;

    if (cls !== "user") {
      const av = document.createElement("div");
      av.className = `av${cls === "human" ? " human" : ""}${merged ? " ghost" : ""}`;
      const avatarSrc = cls === "human" ? options.avatar || "" : agentAvatar;
      if (avatarSrc) {
        const img = document.createElement("img");
        img.src = avatarSrc;
        img.alt = "";
        av.appendChild(img);
      } else {
        av.textContent = (cls === "human" ? options.who || "客" : agentName).slice(0, 1);
      }
      row.appendChild(av);
    }

    const col = document.createElement("div");
    col.className = "col";
    if (options.who && !merged) {
      const w = document.createElement("div");
      w.className = "who";
      w.textContent = options.who;
      col.appendChild(w);
    }

    const b = document.createElement("div");
    b.className = "b";
    if (options.typing) {
      b.innerHTML = '<span class="dots"><i></i><i></i><i></i></span>';
    } else {
      b.innerHTML = cls === "user" ? renderUserContent(text) : renderMarkdown(text);
      if (cls !== "user") enhanceCodeBlocks(b);
    }
    col.appendChild(b);
    row.appendChild(col);
    list.appendChild(row);

    // 同一发送组只在最后一条下面显示时间；超过 5 分钟开新时间标签
    if (merged && lastTimeEl) lastTimeEl.remove();
    const timeEl = document.createElement("div");
    timeEl.className = `time${cls === "user" ? " right" : ""}`;
    timeEl.textContent = fmtHHmm(ts);
    list.appendChild(timeEl);

    lastSender = senderKey;
    lastTimeMs = ts;
    lastTimeEl = timeEl;
    scroll();
    return b;
  }

  function enhanceCodeBlocks(root: HTMLElement) {
    root.querySelectorAll("pre").forEach((pre) => {
      if (pre.querySelector(".code-copy")) return;
      const codeEl = pre.querySelector("code");
      const raw = codeEl?.textContent ?? pre.textContent ?? "";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "code-copy";
      btn.textContent = "复制";
      btn.onclick = () => {
        navigator.clipboard?.writeText(raw).then(() => {
          btn.textContent = "已复制";
          setTimeout(() => (btn.textContent = "复制"), 1500);
        });
      };
      pre.appendChild(btn);
    });
  }

  const copySvg =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><rect x="9" y="9" width="11" height="11" rx="2" stroke="currentColor" stroke-width="1.9"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';
  const thumbUpSvg =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M7 10v11M2 10h3v11H2V10zm5 0l3.2-6.4A1.8 1.8 0 0112 2.5c.9 0 1.6.7 1.6 1.6V9h5.2a2 2 0 011.96 2.4l-1.3 6.5A2 2 0 0117.5 19.5H7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const thumbDownSvg =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M17 14V3M22 14h-3V3h3v11zm-5 0l-3.2 6.4A1.8 1.8 0 0112 21.5c-.9 0-1.6-.7-1.6-1.6V15H5.2a2 2 0 01-1.96-2.4l1.3-6.5A2 2 0 016.5 4.5H17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function removeTypingBubble(b: HTMLElement | null) {
    if (!b) return;
    const row = b.closest(".row");
    if (!row) return;
    const next = row.nextElementSibling;
    if (next && next.classList.contains("time")) {
      if (lastTimeEl === next) lastTimeEl = null;
      next.remove();
    }
    row.remove();
    lastSender = "";
  }

  function attachMsgActions(bubble: HTMLElement, text: string, messageId: number, initialFb?: { rating?: string; reason?: string }) {
    const col = bubble.parentElement;
    if (!col || col.querySelector(".msg-actions")) return;
    const bar = document.createElement("div");
    bar.className = "msg-actions";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "act-btn";
    copyBtn.innerHTML = `${copySvg}<span>${tr().copy}</span>`;
    copyBtn.onclick = () => {
      navigator.clipboard?.writeText(text).then(() => {
        copyBtn.innerHTML = `${copySvg}<span>${tr().copied}</span>`;
        setTimeout(() => (copyBtn.innerHTML = `${copySvg}<span>${tr().copy}</span>`), 1500);
      });
    };

    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.className = `act-btn${initialFb?.rating === "up" ? " on" : ""}`;
    upBtn.innerHTML = `${thumbUpSvg}<span>${tr().helpful}</span>`;

    const downBtn = document.createElement("button");
    downBtn.type = "button";
    downBtn.className = `act-btn down${initialFb?.rating === "down" ? " on" : ""}`;
    downBtn.setAttribute("aria-label", tr().notHelpful);
    downBtn.innerHTML = thumbDownSvg;

    let reasonsEl: HTMLElement | null = null;
    const sendFb = async (rating: "up" | "down", reason?: string) => {
      try {
        await api(`/messages/${messageId}/feedback`, { method: "POST", body: JSON.stringify({ rating, reason }) });
      } catch {
        /* ignore */
      }
    };

    upBtn.onclick = () => {
      upBtn.classList.add("on");
      downBtn.classList.remove("on");
      reasonsEl?.remove();
      reasonsEl = null;
      sendFb("up");
    };

    downBtn.onclick = () => {
      downBtn.classList.add("on");
      upBtn.classList.remove("on");
      sendFb("down");
      if (reasonsEl) return;
      reasonsEl = document.createElement("div");
      reasonsEl.className = "act-reasons";
      for (const r of tr().reasons) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "reason-chip";
        chip.textContent = r;
        chip.onclick = () => {
          sendFb("down", r);
          if (reasonsEl) reasonsEl.innerHTML = `<span style="font-size:11px;color:#b45309">${esc(tr().feedbackThanks)}${esc(r)}</span>`;
        };
        reasonsEl.appendChild(chip);
      }
      col.appendChild(reasonsEl);
      scroll();
    };

    bar.appendChild(upBtn);
    bar.appendChild(downBtn);
    bar.appendChild(copyBtn);
    col.appendChild(bar);
    if (initialFb?.rating === "down" && initialFb.reason) {
      const note = document.createElement("div");
      note.className = "act-reasons";
      note.innerHTML = `<span style="font-size:11px;color:#b45309">${esc(tr().alreadyFeedback)}${esc(initialFb.reason)}</span>`;
      col.appendChild(note);
    }
  }

  function showQuickReplies(replies: string[]) {
    if (!replies.length) return;
    chipsWrap = document.createElement("div");
    chipsWrap.className = "chips";
    for (const q of replies.slice(0, 6)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip";
      btn.textContent = q;
      btn.onclick = () => {
        input.value = q;
        send();
      };
      chipsWrap.appendChild(btn);
    }
    list.appendChild(chipsWrap);
    scroll();
  }

  async function api(path: string, init: RequestInit = {}) {
    return fetch(`/api/public${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) },
    });
  }

  let lastHumanNick: string | undefined;
  function updateStatus(humanNick?: string) {
    if (humanNick !== undefined) lastHumanNick = humanNick;
    const t = tr();
    const dot = $("dot");
    dot.className = status === "pending_human" ? "dot wait" : "dot";
    $("subtitle").textContent =
      status === "human"
        ? t.humanSub.replace("{name}", lastHumanNick ? " " + lastHumanNick : "")
        : status === "pending_human"
          ? t.pendingSub
          : t.onlineSub;
    const hoBtn = $("handoff");
    if (hoBtn) {
      hoBtn.style.display = status === "ai" && token ? "flex" : "none";
      if (!hoBtn.hasAttribute("disabled") || status === "ai") {
        hoBtn.textContent = t.handoff;
      }
      hoBtn.title = t.handoffTitle;
      hoBtn.setAttribute("aria-label", t.handoff);
    }
  }

  function applyUiLang(l: Lang) {
    activeLang = l;
    document.documentElement.lang = l;
    const t = tr();
    input.placeholder = t.placeholder;
    $("newchat").title = t.newChatTitle;
    $("langBtn").title = t.langTitle;
    $("imgBtn").title = t.imgTitle;
    const expBtn = $("expand");
    if (expBtn) expBtn.title = expanded ? t.restoreTitle : t.expandTitle;
    const bp = $("brandPrefix");
    if (bp) bp.textContent = t.poweredPrefix;
    const bn = $("brandName");
    if (bn) bn.textContent = t.brandName;
    const bs = $("brandSuffix");
    if (bs) bs.textContent = t.poweredSuffix;
    const bl = $("brandLink") as HTMLAnchorElement | null;
    if (bl) bl.title = t.brandTitle;
    const bi = $("brandIcon") as HTMLImageElement | null;
    if (bi) bi.alt = t.brandName;
    document.querySelectorAll<HTMLButtonElement>(".lang-item").forEach((el) => {
      el.classList.toggle("on", el.dataset.lang === l);
    });
    if (lastCfg) {
      const lc = localizedCfg();
      agentName = lc.title;
      $("title").textContent = agentName;
      document.title = agentName;
      if (welcomeBubbleEl && !hasUserMsg) {
        welcomeBubbleEl.innerHTML = renderMarkdown(lc.welcome);
        if (chipsWrap) {
          chipsWrap.remove();
          chipsWrap = null;
        }
        showQuickReplies(lc.quickReplies);
      }
    }
    updateStatus();
  }

  $("langBtn").onclick = (e) => {
    e.stopPropagation();
    const menu = $("langMenu");
    const r = $("langBtn").getBoundingClientRect();
    menu.style.top = `${Math.round(r.bottom + 6)}px`;
    menu.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
    menu.classList.toggle("show");
  };
  document.querySelectorAll<HTMLButtonElement>(".lang-item").forEach((el) => {
    el.onclick = (e) => {
      e.stopPropagation();
      const l = normalizeLang(el.dataset.lang);
      try {
        localStorage.setItem(langStoreKey, l);
      } catch {
        /* ignore */
      }
      applyUiLang(l);
      $("langMenu").classList.remove("show");
    };
  });
  document.addEventListener("click", () => $("langMenu")?.classList.remove("show"));

  async function start() {
    applyUiLang(activeLang);
    const cfgRes = await api(`/channels/${key}`);
    if (!cfgRes.ok) {
      addMsg("system", tr().unavailable);
      return;
    }
    const cfg = await cfgRes.json();
    lastCfg = cfg;
    const color = cfg.appearance?.color;
    if (color) {
      const m = String(color).trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
      const raw = m ? (m[1].length === 3 ? m[1][0] + m[1][0] + m[1][1] + m[1][1] + m[1][2] + m[1][2] : m[1]) : "4f46e5";
      const n = parseInt(raw, 16);
      const r = (n >> 16) & 255;
      const g = (n >> 8) & 255;
      const b = n & 255;
      const lum = (rr: number, gg: number, bb: number) => {
        const [sr, sg, sb] = [rr, gg, bb].map((v) => {
          const c = v / 255;
          return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
      };
      const light = lum(r, g, b) > 0.42;
      let inkHex = `#${raw}`;
      let ir = r;
      let ig = g;
      let ib = b;
      if (lum(r, g, b) > 0.20) {
        let f = 0.85;
        while (f > 0.2 && lum(Math.round(r * f), Math.round(g * f), Math.round(b * f)) > 0.18) {
          f -= 0.08;
        }
        ir = Math.round(r * f);
        ig = Math.round(g * f);
        ib = Math.round(b * f);
        inkHex = `#${((1 << 24) + (ir << 16) + (ig << 8) + ib).toString(16).slice(1)}`;
      }
      const c2 = light
        ? `#${((1 << 24) + (Math.round(r * 0.98) << 16) + (Math.round(g * 0.91) << 8) + Math.round(b * 0.78)).toString(16).slice(1)}`
        : darken(`#${raw}`, 0.18);
      const rootStyle = document.documentElement.style;
      rootStyle.setProperty("--c", `#${raw}`);
      rootStyle.setProperty("--c2", c2);
      rootStyle.setProperty("--c-rgb", `${r}, ${g}, ${b}`);
      rootStyle.setProperty("--c-ink", inkHex);
      rootStyle.setProperty("--c-ink-rgb", `${ir}, ${ig}, ${ib}`);
      rootStyle.setProperty("--on-c", light ? "#182940" : "#ffffff");
      rootStyle.setProperty("--hdr-btn-bg", light ? "rgba(24,41,64,.09)" : "rgba(255,255,255,.14)");
      rootStyle.setProperty("--hdr-btn-hover", light ? "rgba(24,41,64,.16)" : "rgba(255,255,255,.24)");
      rootStyle.setProperty("--hdr-avatar-ring", light ? "rgba(24,41,64,.16)" : "rgba(255,255,255,.55)");
      rootStyle.setProperty("--dot-c", light ? "#15803d" : "#4ade80");
      rootStyle.setProperty("--dot-ring", light ? "rgba(21,128,61,.26)" : "rgba(74,222,128,.28)");
      rootStyle.setProperty("--dot-wait-c", light ? "#b45309" : "#fbbf24");
      rootStyle.setProperty("--dot-wait-ring", light ? "rgba(180,83,9,.26)" : "rgba(251,191,36,.28)");
    }
    const lc = localizedCfg();
    agentName = lc.title;
    agentAvatar = cfg.appearance?.avatar || "";
    $("title").textContent = agentName;
    if (agentAvatar) {
      $("avatar").innerHTML = `<img src="${esc(agentAvatar)}" alt="" />`;
    } else {
      $("avatar").textContent = agentName.slice(0, 1);
    }
    document.title = agentName;
    toParent({ type: "appearance", color, position: cfg.appearance?.position });

    const res = await api(`/channels/${key}/sessions`, {
      method: "POST",
      body: JSON.stringify({
        token: token ?? undefined,
        user: identity ?? undefined,
        context: {
          pageUrl: hostFrom.slice(0, 1000),
          pageTitle: hostTitle.slice(0, 200),
          referrer: (document.referrer || "").slice(0, 1000),
          language: activeLang,
          timezone: hostTz.slice(0, 64),
          screen: hostScreen.slice(0, 32),
        },
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      addMsg("system", data.error || tr().connectFail);
      return;
    }
    token = data.token;
    localStorage.setItem(storeKey, data.token);
    status = data.status;
    list.innerHTML = "";
    lastSender = "";
    lastTimeEl = null;
    csatCardEl = null;
    chipsWrap = null;
    hasUserMsg = false;

    welcomeBubbleEl = addMsg("bot", lc.welcome);
    const history = data.messages ?? [];
    for (const m of history) {
      if (m.role === "user") hasUserMsg = true;
      const b = addMsg(m.role, m.content, {
        who: m.role === "human_agent" ? m.nickname || tr().humanAgent : undefined,
        avatar: m.avatar || undefined,
        createdAt: m.created_at,
      });
      if (m.role === "assistant" && m.id) attachMsgActions(b, m.content, Number(m.id), m.feedback);
      lastId = Math.max(lastId, m.id);
    }
    if (!hasUserMsg) {
      showQuickReplies(lc.quickReplies);
    }
    if (data.csat) {
      renderCsatCard(data.csat);
    } else if (data.csatInvited) {
      renderCsatCard();
    }
    updateStatus();
    syncSendState();
    connectStream();
    poll();
  }

  function renderCsatCard(existing?: { score: number; comment?: string }) {
    if (csatCardEl) csatCardEl.remove();
    const card = document.createElement("div");
    card.className = "csat-card";
    if (existing) {
      card.innerHTML = `<div class="csat-title" style="margin-bottom:2px;color:#059669">${esc(tr().csatDone)}${"★".repeat(existing.score)}${"☆".repeat(5 - existing.score)}</div>${existing.comment ? `<div style="font-size:12px;color:#64748b;text-align:center">${esc(existing.comment)}</div>` : ""}`;
      list.appendChild(card);
      csatCardEl = card;
      scroll();
      return;
    }

    let score = 5;
    const selectedTags = new Set<string>();
    const title = document.createElement("div");
    title.className = "csat-title";
    title.textContent = tr().csatTitle;

    const starsWrap = document.createElement("div");
    starsWrap.className = "csat-stars";
    const starBtns: HTMLButtonElement[] = [];
    const syncStars = () => {
      starBtns.forEach((btn, idx) => {
        btn.classList.toggle("on", idx < score);
        btn.textContent = idx < score ? "★" : "☆";
      });
    };
    for (let i = 1; i <= 5; i++) {
      const s = document.createElement("button");
      s.type = "button";
      s.className = "csat-star";
      s.setAttribute("aria-label", `${i} ★`);
      s.onclick = () => {
        score = i;
        syncStars();
      };
      starBtns.push(s);
      starsWrap.appendChild(s);
    }
    syncStars();

    const tagsWrap = document.createElement("div");
    tagsWrap.className = "csat-tags";
    for (const label of tr().csatTags) {
      const tb = document.createElement("button");
      tb.type = "button";
      tb.className = "csat-tag";
      tb.textContent = label;
      tb.onclick = () => {
        if (selectedTags.has(label)) {
          selectedTags.delete(label);
          tb.classList.remove("on");
        } else {
          selectedTags.add(label);
          tb.classList.add("on");
        }
      };
      tagsWrap.appendChild(tb);
    }

    const commentInput = document.createElement("input");
    commentInput.className = "csat-input";
    commentInput.placeholder = tr().csatPlaceholder;
    commentInput.maxLength = 300;

    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "csat-submit";
    submitBtn.textContent = tr().csatSubmit;
    submitBtn.onclick = async () => {
      submitBtn.disabled = true;
      submitBtn.textContent = tr().csatSubmitting;
      try {
        const res = await api("/csat", {
          method: "POST",
          body: JSON.stringify({ score, comment: commentInput.value.trim(), tags: Array.from(selectedTags) }),
        });
        if (res.ok) {
          renderCsatCard({ score, comment: commentInput.value.trim() });
        } else {
          submitBtn.disabled = false;
          submitBtn.textContent = tr().csatSubmit;
        }
      } catch {
        submitBtn.disabled = false;
        submitBtn.textContent = tr().csatSubmit;
      }
    };

    card.appendChild(title);
    card.appendChild(starsWrap);
    card.appendChild(tagsWrap);
    card.appendChild(commentInput);
    card.appendChild(submitBtn);
    list.appendChild(card);
    csatCardEl = card;
    scroll();
  }

  function handleIncomingMessage(m: any) {
    const id = Number(m?.id ?? 0);
    if (!id || id <= lastId) return;
    lastId = id;
    if (m.role === "assistant") return;
    if (m.role === "human_agent") {
      updateStatus(m.nickname || undefined);
      if (!isOpened) {
        unread += 1;
        toParent({ type: "unread", count: unread });
      }
    }
    addMsg(m.role, m.content, {
      who: m.role === "human_agent" ? m.nickname || "人工客服" : undefined,
      avatar: m.avatar || undefined,
      createdAt: m.created_at,
      animate: true,
    });
    if (m.csat_invite && !csatCardEl) {
      renderCsatCard();
    }
  }

  function connectStream() {
    if (es) {
      es.close();
      es = null;
    }
    if (!token) return;
    es = new EventSource(`/api/public/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener("message", (e) => {
      try {
        const ev = JSON.parse((e as MessageEvent).data);
        if (ev.message) handleIncomingMessage(ev.message);
      } catch {
        /* ignore */
      }
    });
    es.addEventListener("status", (e) => {
      try {
        const ev = JSON.parse((e as MessageEvent).data);
        if (ev.status && ev.status !== status) {
          status = ev.status;
          updateStatus();
        }
      } catch {
        /* ignore */
      }
    });
    es.addEventListener("csat_invite", () => {
      if (!csatCardEl) renderCsatCard();
    });
  }

  async function poll() {
    clearTimeout(pollTimer);
    if (!busy && token) {
      try {
        const res = await api(`/messages?after=${lastId}`);
        if (res.ok) {
          const data = await res.json();
          if (data.status !== status) {
            status = data.status;
            updateStatus();
          }
          for (const m of data.messages) handleIncomingMessage(m);
        }
      } catch {
        /* 忽略网络错误 */
      }
    }
    pollTimer = window.setTimeout(poll, 30000);
  }

  function clearPendingImg() {
    pendingImageUrl = "";
    pendingImgBar.classList.remove("show");
    pendingImgThumb.src = "";
    pendingImgName.textContent = "";
    syncSendState();
  }

  async function uploadImageFile(file: File) {
    if (!token || uploading) return;
    if (file.size > 5 * 1024 * 1024) {
      addMsg("system", tr().imgTooLarge);
      return;
    }
    uploading = true;
    imgBtn.disabled = true;
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/public/uploads", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        addMsg("system", data.error || tr().imgFail);
        return;
      }
      pendingImageUrl = data.url;
      pendingImgThumb.src = data.url;
      pendingImgName.textContent = data.name || file.name || tr().imgReady;
      pendingImgBar.classList.add("show");
      input.focus();
    } catch {
      addMsg("system", tr().imgFail);
    } finally {
      uploading = false;
      imgBtn.disabled = false;
      syncSendState();
    }
  }

  async function send() {
    const rawText = input.value.trim();
    const imgMd = pendingImageUrl ? `![图片](${pendingImageUrl})` : "";
    const text = [rawText, imgMd].filter(Boolean).join("\n");
    if (!text || busy || !token) return;
    if (chipsWrap) {
      chipsWrap.remove();
      chipsWrap = null;
    }
    input.value = "";
    clearPendingImg();
    autoSize();
    stickBottom = true;
    hasUserMsg = true;
    addMsg("user", text, { animate: true });
    scroll(true);
    busy = true;
    syncSendState();

    let bubble: HTMLElement | null = status === "ai" || status === "pending_human" ? addMsg("bot", "", { typing: true, animate: true }) : null;
    let acc = "";
    let hasDelta = false;
    try {
      const res = await api("/messages", { method: "POST", body: JSON.stringify({ text, language: activeLang }) });
      if (!res.ok || !res.body) {
        removeTypingBubble(bubble);
        const err = await res.json().catch(() => ({}));
        addMsg("system", err.error || tr().sendFailed);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const dataLine = block.split("\n").find((l) => l.startsWith("data:"));
          if (!dataLine) continue;
          const ev = JSON.parse(dataLine.slice(5).trim());
          if (ev.type === "delta") {
            if (!bubble) bubble = addMsg("bot", "", { animate: true });
            hasDelta = true;
            acc += ev.text;
            bubble.innerHTML = renderMarkdown(acc);
            scroll();
          } else if (ev.type === "tool_start") {
            const t = document.createElement("div");
            t.className = "tool";
            t.id = `tool-${ev.id}`;
            const label = ev.name === "kb_search" ? tr().kbSearching : tr().toolSearching;
            t.innerHTML = `<span class="spin"></span><span>${label}</span>`;
            const row = bubble?.closest(".row");
            if (row) list.insertBefore(t, row);
            else list.appendChild(t);
            scroll();
          } else if (ev.type === "tool_end") {
            document.getElementById(`tool-${ev.id}`)?.remove();
          } else if (ev.type === "handoff") {
            status = "pending_human";
            updateStatus();
          } else if (ev.type === "error") {
            if (!hasDelta) removeTypingBubble(bubble);
            addMsg("system", ev.message || tr().netErr);
          } else if (ev.type === "done") {
            if (ev.messageId) {
              lastId = Math.max(lastId, ev.messageId);
              if (bubble && hasDelta) {
                enhanceCodeBlocks(bubble);
                attachMsgActions(bubble, acc, Number(ev.messageId));
                scroll();
              }
            }
          } else if (ev.type === "queued") {
            lastId = Math.max(lastId, ev.messageId);
          }
        }
      }
    } catch {
      if (!hasDelta) removeTypingBubble(bubble);
      addMsg("system", tr().netErr);
    } finally {
      if (bubble && !hasDelta) removeTypingBubble(bubble);
      busy = false;
      syncSendState();
      input.focus();
    }
  }

  function syncSendState() {
    sendBtn.disabled = busy || uploading || !token || (!input.value.trim() && !pendingImageUrl);
  }

  function autoSize() {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 98) + "px";
    input.style.overflowY = input.scrollHeight > 98 ? "auto" : "hidden";
  }

  imgBtn.onclick = () => imgFile.click();
  imgFile.onchange = () => {
    const f = imgFile.files?.[0];
    imgFile.value = "";
    if (f) void uploadImageFile(f);
  };
  $("pendingImgClear").onclick = clearPendingImg;
  input.addEventListener("paste", (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const it of items) {
      if (it.type.startsWith("image/")) {
        const f = it.getAsFile();
        if (f) {
          e.preventDefault();
          void uploadImageFile(f);
          break;
        }
      }
    }
  });
  list.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    if (target && target.tagName === "IMG" && target.classList.contains("chat-img")) {
      lightboxImg.src = (target as HTMLImageElement).src;
      lightbox.classList.add("show");
    }
  });
  lightbox.onclick = () => {
    lightbox.classList.remove("show");
    lightboxImg.src = "";
  };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && lightbox.classList.contains("show")) {
      lightbox.classList.remove("show");
      lightboxImg.src = "";
    }
  });

  input.addEventListener("input", () => {
    autoSize();
    syncSendState();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
  sendBtn.onclick = send;

  $("handoff").onclick = async () => {
    if (!token || busy || status !== "ai") return;
    const btn = $("handoff") as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = tr().handoffBusy;
    try {
      const res = await api("/handoff", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        addMsg("system", data.error || tr().handoffFail);
      } else {
        status = data.status || "pending_human";
        updateStatus();
        addMsg("system", data.message || tr().handoffOk);
      }
    } catch {
      addMsg("system", tr().netErr);
    } finally {
      btn.disabled = false;
      btn.textContent = tr().handoff;
    }
  };

  $("newchat").onclick = () => {
    if (busy) return;
    localStorage.removeItem(storeKey);
    token = null;
    lastId = 0;
    status = "ai";
    es?.close();
    es = null;
    clearTimeout(pollTimer);
    start();
  };

  if (!embed) {
    document.addEventListener("visibilitychange", () => {
      isOpened = !document.hidden;
    });
  }

  window.addEventListener("message", (e) => {
    if (e.data?.source !== "lingda-host") return;
    if (e.data.type === "opened") {
      isOpened = true;
      unread = 0;
      toParent({ type: "unread", count: 0 });
    } else if (e.data.type === "closed") {
      isOpened = false;
    } else if (e.data.type === "host_env" && embed) {
      $("expand").style.display = e.data.desktop ? "flex" : "none";
    } else if (e.data.type === "set_lang" && e.data.lang) {
      const l = normalizeLang(e.data.lang);
      try {
        localStorage.setItem(langStoreKey, l);
      } catch {
        /* ignore */
      }
      applyUiLang(l);
    } else if (e.data.type === "identify" && e.data.user) {
      const changed = JSON.stringify(identity) !== JSON.stringify(e.data.user);
      identity = e.data.user;
      if (changed) {
        if (!token) {
          start();
        } else {
          api(`/channels/${key}/sessions`, {
            method: "POST",
            body: JSON.stringify({ token, user: identity }),
          }).catch(() => {});
        }
      }
    }
  });

  toParent({ type: "ready" });
  start();
})();
