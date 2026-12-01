import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ToolCallList } from "../components/tool-call-list";
import { LangSwitch, useI18n } from "../i18n";
import {
  BarChartOutlined,
  BellOutlined,
  BookOutlined,
  CheckCircleOutlined,
  ClearOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  CommentOutlined,
  ControlOutlined,
  DislikeOutlined,
  DownOutlined,
  DownloadOutlined,
  ExclamationCircleOutlined,
  ExportOutlined,
  FileTextOutlined,
  GlobalOutlined,
  HomeOutlined,
  IdcardOutlined,
  InboxOutlined,
  LikeOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MessageOutlined,
  MoreOutlined,
  MutedOutlined,
  PictureOutlined,
  PlusOutlined,
  ProfileOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
  ShoppingOutlined,
  SoundOutlined,
  StarOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  ToolOutlined,
  TranslationOutlined,
  UserOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  Drawer,
  Dropdown,
  Empty,
  Form,
  Grid,
  Input,
  List,
  Modal,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import { can, ROLE_LABELS, type Role } from "@lingda/shared";
import { get, patch, post, put } from "../api";
import { useSession } from "../session";
import { ChatMessageContent, Markdown } from "../markdown";
import { Loading, fmtTime, run, stripMarkdown, toast, useLoad } from "../ui";
import { ProfileModal } from "../components/avatar-picker";

const { Text, Paragraph } = Typography;

type DeskView = "inbox" | "tickets" | "contacts" | "stats";
type PresenceStatus = "online" | "busy" | "offline";

const PRESENCE_META: Record<PresenceStatus, { label: string; color: string }> = {
  online: { label: "在线接待", color: "#10b981" },
  busy: { label: "忙碌勿扰", color: "#f59e0b" },
  offline: { label: "离线小休", color: "#94a3b8" },
};

const CONV_STATUS: Record<string, { label: string; color: string }> = {
  ai: { label: "AI 接待", color: "indigo" },
  pending_human: { label: "待接入", color: "warning" },
  human: { label: "人工接待", color: "success" },
  closed: { label: "已结束", color: "default" },
};

const TICKET_STATUS: Record<string, { label: string; color: string }> = {
  open: { label: "待处理", color: "warning" },
  in_progress: { label: "处理中", color: "processing" },
  resolved: { label: "已解决", color: "success" },
  closed: { label: "已关闭", color: "default" },
};

const PRIO_META: Record<string, { label: string; color: string }> = {
  urgent: { label: "紧急", color: "red" },
  high: { label: "高", color: "orange" },
  normal: { label: "普通", color: "blue" },
  low: { label: "低", color: "default" },
};

const LEAD_STATUS: Record<string, { label: string; color: string }> = {
  new: { label: "待跟进", color: "warning" },
  following: { label: "跟进中", color: "processing" },
  converted: { label: "已转化", color: "success" },
  closed: { label: "已关闭", color: "default" },
};

const SLA_HOURS: Record<string, number> = { urgent: 2, high: 8, normal: 24, low: 72 };

function formatTicketSla(ticket: any, nowMs: number): { label: string; color: string; overdue: boolean } {
  if (ticket.status === "resolved" || ticket.status === "closed") {
    return { label: "已达标", color: "success", overdue: false };
  }
  const base = ticket.due_at
    ? Date.parse(ticket.due_at)
    : Date.parse(ticket.created_at) + (SLA_HOURS[ticket.priority] ?? 24) * 3600_000;
  if (!Number.isFinite(base)) return { label: "-", color: "default", overdue: false };
  const diffMin = Math.round((base - nowMs) / 60_000);
  if (diffMin < 0) {
    const abs = Math.abs(diffMin);
    const label = abs >= 60 ? `已超时 ${Math.floor(abs / 60)}h` : `已超时 ${abs}m`;
    return { label, color: "error", overdue: true };
  }
  if (diffMin < 60) return { label: `剩余 ${Math.max(1, diffMin)}m`, color: "warning", overdue: false };
  const hrs = Math.round(diffMin / 60);
  return { label: `剩余 ${hrs}h`, color: diffMin <= 120 ? "warning" : "default", overdue: false };
}

function formatWaitSla(since: string | null | undefined, nowMs: number): { label: string; color: string } | null {
  if (!since) return null;
  const ts = Date.parse(since);
  if (!Number.isFinite(ts)) return null;
  const mins = Math.max(0, Math.floor((nowMs - ts) / 60_000));
  if (mins >= 3) return { label: `等待 ${mins} 分`, color: "error" };
  return { label: mins === 0 ? "刚刚接入" : `等待 ${mins} 分`, color: "warning" };
}

function downloadCsv(filename: string, headers: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = "\uFEFF" + [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function uploadDeskImage(file: File): Promise<{ url: string; name?: string } | null> {
  if (file.size > 5 * 1024 * 1024) {
    toast.err("图片大小需在 5MB 以内");
    return null;
  }
  try {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/v1/uploads/chat", { method: "POST", body: fd, credentials: "include" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) throw new Error(data.error || "图片上传失败");
    return { url: data.url, name: data.name || file.name };
  } catch (e: any) {
    toast.err(e?.message || "图片上传失败");
    return null;
  }
}

/** 轻量 Web Audio 提示音（无需外部音频资源） */
function playAlertTone(kind: "handoff" | "message") {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = kind === "handoff" ? [660, 880] : [587];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.14;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.09, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.2);
    });
    setTimeout(() => ctx.close().catch(() => {}), 600);
  } catch {
    /* ignore autoplay restrictions */
  }
}

export function DeskPage() {
  const { teamId } = useParams();
  const { me } = useSession();
  const nav = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const screens = Grid.useBreakpoint();
  const isCompact = !screens.lg;
  const isMobile = !screens.md;

  const initialView = (searchParams.get("view") as DeskView) || "inbox";
  const [view, setView] = useState<DeskView>(["inbox", "tickets", "contacts", "stats"].includes(initialView) ? initialView : "inbox");
  const [bucket, setBucket] = useState<string>("pending_human");
  const [projectFilter, setProjectFilter] = useState<string>("");
  const [kw, setKw] = useState<string>("");
  const [selectedConvId, setSelectedConvId] = useState<string | null>(() => searchParams.get("conv"));
  const [rightOpen, setRightOpen] = useState(() => (typeof window !== "undefined" ? window.innerWidth >= 992 : true));
  const [soundOn, setSoundOn] = useState(() => localStorage.getItem("lingda:desk_sound") !== "0");
  const [presence, setPresence] = useState<PresenceStatus>("online");
  const [profileOpen, setProfileOpen] = useState(false);
  const [housekeeping, setHousekeeping] = useState(false);
  const [sseRev, setSseRev] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const { lang, toggleLang, t } = useI18n();

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const team = me?.teams.find((t) => t.id === teamId);
  const role = (team?.role ?? "viewer") as Role;
  const canHandle = can(role, "conversation.handle");

  const projects = useLoad(() => (teamId ? get<any[]>(`/teams/${teamId}/projects`) : Promise.resolve([])), [teamId]);
  const agentsPresence = useLoad(
    () => (teamId && canHandle ? get<any[]>(`/teams/${teamId}/desk/presence`).catch(() => []) : Promise.resolve([])),
    [teamId, canHandle],
  );
  const convData = useLoad(() => {
    if (!teamId || !canHandle) return Promise.resolve({ counts: {}, items: [] });
    const ps = new URLSearchParams({ bucket });
    if (projectFilter) ps.set("projectId", projectFilter);
    if (kw.trim()) ps.set("q", kw.trim());
    return get<{ counts: Record<string, number>; items: any[] }>(`/teams/${teamId}/desk/conversations?${ps.toString()}`);
  }, [teamId, canHandle, bucket, projectFilter, kw]);

  const counts = convData.data?.counts ?? {};
  const pendingCount = Number(counts.pending_human ?? 0);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedConvId;
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;
  const presenceRef = useRef<PresenceStatus>(presence);
  presenceRef.current = presence;
  const reloadConvRef = useRef(convData.reload);
  reloadConvRef.current = convData.reload;
  const reloadPresRef = useRef(agentsPresence.reload);
  reloadPresRef.current = agentsPresence.reload;

  useEffect(() => {
    localStorage.setItem("lingda:desk_sound", soundOn ? "1" : "0");
  }, [soundOn]);

  useEffect(() => {
    document.title = pendingCount > 0 ? `(${pendingCount} 待接入) 灵答客服工作台` : "灵答 · 客服工作台";
  }, [pendingCount]);

  useEffect(() => {
    const convFromUrl = searchParams.get("conv");
    if (convFromUrl) {
      setSelectedConvId(convFromUrl);
      setView("inbox");
      setBucket("all");
    }
  }, [searchParams]);

  // 初次进入且默认待接入队列为空时，自动切换展示全部/我的会话，避免首屏冷清
  const autoSwitchedRef = useRef(false);
  useEffect(() => {
    if (!autoSwitchedRef.current && convData.data && bucket === "pending_human" && !convData.data.items.length) {
      autoSwitchedRef.current = true;
      setBucket(Number(counts.mine ?? 0) > 0 ? "mine" : "all");
    }
  }, [convData.data, bucket, counts.mine]);

  // 自动选中第一条会话（仅桌面端）
  useEffect(() => {
    if (!isCompact && view === "inbox" && !selectedConvId && convData.data?.items?.length) {
      setSelectedConvId(convData.data.items[0].id);
    }
  }, [isCompact, view, selectedConvId, convData.data]);

  // 坐席在线态同步 & 5 分钟心跳
  const updatePresence = useCallback(
    async (nextStatus: PresenceStatus, silent = false) => {
      if (!teamId || !canHandle) return;
      setPresence(nextStatus);
      try {
        await put(`/teams/${teamId}/desk/presence`, { status: nextStatus });
        agentsPresence.reload();
        if (!silent) toast.ok(`已切换状态为「${PRESENCE_META[nextStatus].label}」`);
      } catch {
        /* ignore */
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [teamId, canHandle],
  );

  useEffect(() => {
    if (!teamId || !canHandle) return;
    updatePresence("online", true);
    const t = setInterval(() => updatePresence(presenceRef.current, true), 5 * 60 * 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId, canHandle]);

  // 跨项目团队级实时 SSE 推送
  useEffect(() => {
    if (!teamId || !canHandle) return;
    const es = new EventSource(`/api/v1/teams/${teamId}/desk/events`);
    const reloadAll = () => {
      reloadConvRef.current();
    };
    const onHandoff = (e: MessageEvent) => {
      reloadAll();
      if (soundRef.current) playAlertTone("handoff");
      toast.ok("收到新的转人工请求，请及时接入");
      if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden) {
        new Notification("灵答客服工作台 · 新转人工请求", { body: "有访客申请人工客服接待，请及时查看" });
      }
      try {
        const d = JSON.parse(e.data);
        if (d.conversationId && d.conversationId === selectedRef.current) setSseRev((r) => r + 1);
      } catch {
        /* ignore */
      }
    };
    const onMessage = (e: MessageEvent) => {
      reloadAll();
      try {
        const d = JSON.parse(e.data);
        if (d.conversationId && d.conversationId === selectedRef.current) {
          setSseRev((r) => r + 1);
        } else if (soundRef.current) {
          playAlertTone("message");
        }
      } catch {
        /* ignore */
      }
    };
    const onStatus = (e: MessageEvent) => {
      reloadAll();
      try {
        const d = JSON.parse(e.data);
        if (d.conversationId && d.conversationId === selectedRef.current) setSseRev((r) => r + 1);
      } catch {
        /* ignore */
      }
    };
    const onPresence = () => reloadPresRef.current();
    es.addEventListener("handoff", onHandoff);
    es.addEventListener("message", onMessage);
    es.addEventListener("status", onStatus);
    es.addEventListener("presence", onPresence);
    es.addEventListener("housekeeping", reloadAll);
    es.addEventListener("sentiment", onStatus);
    const timer = setInterval(reloadAll, 30000);
    return () => {
      clearInterval(timer);
      es.close();
    };
  }, [teamId, canHandle]);

  if (!me) return <Loading />;
  if (!me.user) {
    nav("/login?next=/desk");
    return null;
  }
  if (!team || !canHandle) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#f8fafc" }}>
        <Card style={{ maxWidth: 420, textAlign: "center" }}>
          <Empty description="您没有当前团队的坐席接待权限或团队不存在" />
          <Button type="primary" style={{ marginTop: 16 }} onClick={() => nav("/console")}>
            返回控制台
          </Button>
        </Card>
      </div>
    );
  }

  const logout = async () => {
    const r = await post("/api/auth/logout");
    location.href = r.logoutUrl ?? "/login";
  };

  const openConversation = (convId: string) => {
    setSelectedConvId(convId);
    setView("inbox");
    setBucket("all");
  };

  const runAiHousekeeping = async () => {
    if (!teamId || housekeeping) return;
    setHousekeeping(true);
    try {
      const res = await post(`/teams/${teamId}/desk/housekeeping`, {
        projectId: projectFilter || undefined,
        useAi: true,
      });
      const closedCnt = Number(res?.autoClosedAi ?? 0) + Number(res?.autoClosedHuman ?? 0);
      const archCnt = Number(res?.archivedOldClosed ?? 0) + Number(res?.archivedRuleNoise ?? 0) + Number(res?.archivedByAi ?? 0);
      toast.ok(
        t(
          `整理完成：自动结束 ${closedCnt} 个超时会话，归档 ${archCnt} 个无效/陈旧会话（AI 甄别 ${res?.aiEvaluated ?? 0} 个）`,
          `Housekeeping done: auto-closed ${closedCnt}, archived ${archCnt} (AI reviewed ${res?.aiEvaluated ?? 0})`,
        ),
      );
      convData.reload();
      agentsPresence.reload();
    } catch (e: any) {
      toast.err(e?.message || t("整理失败", "Housekeeping failed"));
    } finally {
      setHousekeeping(false);
    }
  };

  const selfName = team.display_name || me.user.nickname || "坐席（点击设名）";
  const selfAvatar = team.display_avatar || me.user.avatar || undefined;
  const selfTitle = team.display_title || me.user.title || "";

  return (
    <div className="ld-desk-shell">
      {/* 顶部工作台 Header */}
      <header className="ld-desk-header">
        <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 6 : 12, minWidth: 0, flexShrink: 1 }}>
          <img
            src="/logo.png"
            alt="灵答"
            style={{ width: isMobile ? 26 : 28, height: isMobile ? 26 : 28, borderRadius: 7, flexShrink: 0 }}
          />
          <Text strong style={{ fontSize: isMobile ? 14 : 15, color: "#0f172a", letterSpacing: "-0.01em", whiteSpace: "nowrap" }}>
            {isMobile ? t("客服工作台", "Desk") : t("灵答 · 客服工作台", "LingDa · Service Desk")}
          </Text>
          <Dropdown
            menu={{
              items: me.teams.map((t) => ({
                key: t.id,
                label: (
                  <Space>
                    <span>{t.name}</span>
                    {t.id === teamId && <Tag color="indigo">当前</Tag>}
                  </Space>
                ),
                onClick: () => nav(`/t/${t.id}/desk`),
              })),
            }}
          >
            <div className="ld-desk-team-pill" style={{ minWidth: 0 }}>
              <Text
                style={{
                  fontSize: isMobile ? 12.5 : 13,
                  fontWeight: 500,
                  color: "#0f172a",
                  maxWidth: isMobile ? 68 : 140,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {team.name}
              </Text>
              {!isMobile && (
                <Tag color="blue" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: "17px", paddingInline: 6 }}>
                  {ROLE_LABELS[role]}
                </Tag>
              )}
              <DownOutlined style={{ fontSize: 10, color: "#94a3b8", flexShrink: 0 }} />
            </div>
          </Dropdown>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 6 : 8, flexShrink: 0 }}>
          {!isCompact && (
            <Space size={6} style={{ marginRight: 4 }}>
              <Tag
                color={pendingCount > 0 ? "warning" : "default"}
                style={{ cursor: "pointer", borderRadius: 999, paddingInline: 10, marginInlineEnd: 0 }}
                onClick={() => (setView("inbox"), setBucket("pending_human"))}
              >
                {t("待接入", "Pending")} {pendingCount}
              </Tag>
              <Tag
                color="processing"
                style={{ cursor: "pointer", borderRadius: 999, paddingInline: 10, marginInlineEnd: 0 }}
                onClick={() => (setView("inbox"), setBucket("mine"))}
              >
                {t("我接待中", "Mine")} {Number(counts.mine ?? 0)}
              </Tag>
            </Space>
          )}

          <Select
            size="small"
            value={presence}
            onChange={(v) => updatePresence(v as PresenceStatus)}
            style={{ width: isMobile ? 78 : 112 }}
            options={(["online", "busy", "offline"] as PresenceStatus[]).map((k) => ({
              value: k,
              label: (
                <Space size={5}>
                  <span style={{ width: 7, height: 7, borderRadius: "50%", background: PRESENCE_META[k].color, display: "inline-block" }} />
                  <span>{isMobile ? (k === "online" ? "在线" : k === "busy" ? "忙碌" : "离线") : PRESENCE_META[k].label}</span>
                </Space>
              ),
            }))}
          />

          {!isMobile && <LangSwitch />}

          <Tooltip title={soundOn ? t("关闭新消息提示音", "Mute notifications") : t("开启新消息提示音", "Enable sound")}>
            <Button
              size="small"
              icon={soundOn ? <SoundOutlined style={{ color: "#4f46e5" }} /> : <MutedOutlined style={{ color: "#94a3b8" }} />}
              onClick={() => setSoundOn((s) => !s)}
            />
          </Tooltip>

          {!isMobile && typeof Notification !== "undefined" && Notification.permission !== "granted" && (
            <Tooltip title={t("开启桌面通知提醒", "Enable desktop alerts")}>
              <Button
                size="small"
                icon={<BellOutlined />}
                onClick={() =>
                  Notification.requestPermission().then((p) => {
                    if (p === "granted") toast.ok(t("已开启桌面通知", "Desktop notifications enabled"));
                  })
                }
              />
            </Tooltip>
          )}

          {!isMobile && can(role, "config.edit") && (
            <Button size="small" icon={<ControlOutlined />} onClick={() => nav(`/t/${teamId}`)}>
              {t("管理控制台", "Console")}
            </Button>
          )}

          <Dropdown
            menu={{
              items: [
                { key: "profile", icon: <UserOutlined />, label: "设置客服名称与头像", onClick: () => setProfileOpen(true) },
                ...(isMobile
                  ? [{ key: "lang", icon: <GlobalOutlined />, label: lang === "en" ? "切换中文" : "Switch to English", onClick: toggleLang }]
                  : []),
                ...(isMobile && can(role, "config.edit")
                  ? [{ key: "console", icon: <ControlOutlined />, label: "管理控制台", onClick: () => nav(`/t/${teamId}`) }]
                  : []),
                ...(me.user.isPlatformAdmin
                  ? [{ key: "admin", icon: <SafetyCertificateOutlined />, label: "平台管理后台", onClick: () => nav("/admin") }]
                  : []),
                { key: "home", icon: <HomeOutlined />, label: "返回官网", onClick: () => nav("/") },
                { type: "divider" },
                { key: "logout", icon: <LogoutOutlined />, label: "退出登录", danger: true, onClick: logout },
              ],
            }}
          >
            <div
              className="ld-desk-user-pill"
              style={isMobile ? { padding: "2px 4px", height: 34, gap: 4 } : undefined}
              title="点击修改客服形象与账户"
            >
              <Badge dot color={PRESENCE_META[presence].color} offset={[-2, 24]}>
                <Avatar size={28} src={selfAvatar} style={{ background: "#4f46e5", fontSize: 12 }}>
                  {(selfName || "客").slice(0, 1)}
                </Avatar>
              </Badge>
              {!isMobile && (
                <>
                  <div style={{ lineHeight: 1.15, paddingRight: 2 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: "#0f172a" }}>{selfName}</div>
                    {selfTitle && <div style={{ fontSize: 10.5, color: "#64748b" }}>{selfTitle}</div>}
                  </div>
                  <DownOutlined style={{ fontSize: 10, color: "#94a3b8" }} />
                </>
              )}
            </div>
          </Dropdown>
        </div>
      </header>

      <div className="ld-desk-body">
        {/* 左侧深色极简 Rail（移动端切为底部导航栏） */}
        <nav className="ld-desk-rail" style={isMobile && view === "inbox" && selectedConvId ? { display: "none" } : undefined}>
          {[
            { key: "inbox" as DeskView, icon: <MessageOutlined />, label: "接待", badge: pendingCount },
            { key: "tickets" as DeskView, icon: <ProfileOutlined />, label: "工单", badge: 0 },
            { key: "contacts" as DeskView, icon: <IdcardOutlined />, label: "客户", badge: 0 },
            { key: "stats" as DeskView, icon: <BarChartOutlined />, label: "统计", badge: 0 },
          ].map((navItem) => (
            <div
              key={navItem.key}
              className={`ld-desk-rail-btn${view === navItem.key ? " active" : ""}`}
              onClick={() => {
                setView(navItem.key);
                setSearchParams((prev) => {
                  const next = new URLSearchParams(prev);
                  next.set("view", navItem.key);
                  return next;
                });
              }}
            >
              <Badge count={navItem.badge} size="small" offset={[6, -2]}>
                <div className="ld-desk-rail-icon">{navItem.icon}</div>
              </Badge>
              <span>{navItem.label}</span>
            </div>
          ))}
        </nav>

        {/* 主体区域按视图切换 */}
        {view === "inbox" && (
          <div className="ld-desk-inbox">
            {/* 左栏：跨项目会话队列 */}
            <div className="ld-desk-queue" style={{ display: isCompact && selectedConvId ? "none" : "flex" }}>
              <div style={{ padding: 10, borderBottom: "1px solid #e2e8f0", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", gap: 6 }}>
                  <Select
                    size="small"
                    style={{ flex: 1 }}
                    value={projectFilter}
                    onChange={setProjectFilter}
                    options={[
                      { value: "", label: t("全部项目渠道", "All Projects") },
                      ...(projects.data ?? []).map((p: any) => ({ value: p.id, label: p.name })),
                    ]}
                  />
                  <Tooltip title={t("AI 整理并归档无意义/超时会话", "AI cleanup & archive idle/noise chats")}>
                    <Button size="small" icon={<ClearOutlined />} onClick={runAiHousekeeping} loading={housekeeping}>
                      {t("AI 整理", "AI Clean")}
                    </Button>
                  </Tooltip>
                  <Button size="small" icon={<ReloadOutlined />} onClick={convData.reload} loading={convData.loading} />
                </div>
                <Input.Search
                  allowClear
                  size="small"
                  placeholder={t("搜索访客 / 客户 / 标签 / 消息", "Search visitor / contact / tag / message")}
                  onSearch={setKw}
                  onChange={(e) => !e.target.value && setKw("")}
                />
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {[
                    { key: "pending_human", label: `${t("待接入", "Pending")} (${counts.pending_human ?? 0})` },
                    { key: "mine", label: `${t("我的", "Mine")} (${counts.mine ?? 0})` },
                    { key: "human", label: `${t("人工", "Human")} (${counts.human ?? 0})` },
                    { key: "ai", label: `AI (${counts.ai ?? 0})` },
                    { key: "closed", label: t("已结束", "Closed") },
                    { key: "archived", label: `${t("已归档", "Archived")} (${counts.archived ?? 0})` },
                    { key: "all", label: t("全部", "All") },
                  ].map((tab) => (
                    <Button
                      key={tab.key}
                      size="small"
                      type={bucket === tab.key ? "primary" : "text"}
                      style={{ fontSize: 12, paddingInline: 8, height: 26, borderRadius: 6 }}
                      onClick={() => setBucket(tab.key)}
                    >
                      {tab.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div style={{ flex: 1, overflowY: "auto" }}>
                {!(convData.data?.items?.length ?? 0) ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前队列暂无会话" style={{ marginTop: 48 }} />
                ) : (
                  (convData.data?.items ?? []).map((c: any) => {
                    const st = CONV_STATUS[c.status] ?? { label: c.status, color: "default" };
                    const active = c.id === selectedConvId;
                    const waitSla = c.status === "pending_human" ? formatWaitSla(c.meta?.handoffAt || c.last_message_at, nowMs) : null;
                    const csatScore = c.meta?.csat?.score;
                    return (
                      <div
                        key={c.id}
                        className={`ld-desk-queue-item${active ? " active" : ""}`}
                        onClick={() => setSelectedConvId(c.id)}
                      >
                        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                          <Badge dot={c.status === "pending_human"} offset={[-2, 2]}>
                            <Avatar size={34} style={{ background: c.status === "human" ? "#10b981" : "#4f46e5", flexShrink: 0 }}>
                              {(c.contact_name || c.title || c.visitor_id || "访").slice(0, 1)}
                            </Avatar>
                          </Badge>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                              <Text strong ellipsis style={{ fontSize: 13.5, flex: 1 }}>
                                {c.contact_name || c.title || c.visitor_id}
                              </Text>
                              <Text type="secondary" style={{ fontSize: 11, flexShrink: 0 }}>
                                {fmtTime(c.last_message_at).slice(5)}
                              </Text>
                            </div>
                            <Text type="secondary" ellipsis style={{ display: "block", fontSize: 12, marginTop: 2 }}>
                              {stripMarkdown(c.last_message) || "暂无消息"}
                            </Text>
                            <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 4, marginTop: 6 }}>
                              <Tag color={st.color} style={{ marginInlineEnd: 0, fontSize: 10.5, lineHeight: "16px" }}>
                                {st.label}
                              </Tag>
                              {waitSla && (
                                <Tag color={waitSla.color} style={{ marginInlineEnd: 0, fontSize: 10.5, lineHeight: "16px" }}>
                                  {waitSla.label}
                                </Tag>
                              )}
                              {c.archived_at && (
                                <Tag color="default" style={{ marginInlineEnd: 0, fontSize: 10.5, lineHeight: "16px" }}>
                                  {t("已归档", "Archived")}
                                </Tag>
                              )}
                              {c.meta?.context?.language && (
                                <Tag style={{ marginInlineEnd: 0, fontSize: 10.5, lineHeight: "16px", background: "#f1f5f9", borderColor: "#e2e8f0" }}>
                                  {c.meta.context.language}
                                </Tag>
                              )}
                              {c.project_name && (
                                <Tag style={{ marginInlineEnd: 0, fontSize: 10.5, lineHeight: "16px", background: "#f8fafc" }}>
                                  {c.project_name}
                                </Tag>
                              )}
                              {csatScore && (
                                <Tag color="gold" style={{ marginInlineEnd: 0, fontSize: 10.5, lineHeight: "16px" }}>
                                  ★{csatScore}
                                </Tag>
                              )}
                              {c.has_downvote && (
                                <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 10.5, lineHeight: "16px" }}>
                                  差评
                                </Tag>
                              )}
                              {c.meta?.sentiment?.level && (
                                <Tag
                                  color={c.meta.sentiment.level === "angry" ? "red" : "orange"}
                                  style={{ marginInlineEnd: 0, fontSize: 10.5, lineHeight: "16px" }}
                                >
                                  {c.meta.sentiment.level === "angry" ? "强烈不满" : "不满"}
                                </Tag>
                              )}
                              {c.assignee_name && (
                                <Text type="secondary" style={{ fontSize: 11 }}>
                                  · {c.assignee_name}
                                </Text>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 中栏 & 右栏：会话主画布 + 360° 客户信息面板 */}
            <div style={{ flex: 1, minWidth: 0, display: isCompact && !selectedConvId ? "none" : "flex", height: "100%" }}>
              {selectedConvId ? (
                <DeskConversationPane
                  teamId={teamId!}
                  convId={selectedConvId}
                  sseRev={sseRev}
                  members={agentsPresence.data ?? []}
                  rightOpen={rightOpen}
                  isCompact={isCompact}
                  isMobile={isMobile}
                  onToggleRight={() => setRightOpen((o) => !o)}
                  onBack={isCompact ? () => setSelectedConvId(null) : undefined}
                  onUpdated={() => {
                    convData.reload();
                    agentsPresence.reload();
                  }}
                />
              ) : (
                <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", background: "#f8fafc" }}>
                  <Empty description="从左侧队列选择一位访客开始接待" />
                </div>
              )}
            </div>
          </div>
        )}

        {view === "tickets" && (
          <DeskTicketsView
            teamId={teamId!}
            projects={projects.data ?? []}
            members={agentsPresence.data ?? []}
            isMobile={isMobile}
            onOpenConv={openConversation}
          />
        )}

        {view === "contacts" && <DeskContactsView teamId={teamId!} isMobile={isMobile} onOpenConv={openConversation} />}

        {view === "stats" && <DeskStatsView teamId={teamId!} isMobile={isMobile} />}
      </div>
      <ProfileModal
        open={profileOpen}
        teamId={teamId}
        initialProfile={{
          nickname: team.display_name || me.user.nickname,
          title: team.display_title || me.user.title,
          avatar: team.display_avatar || me.user.avatar,
        }}
        onClose={() => {
          setProfileOpen(false);
          reloadPresRef.current();
        }}
      />
    </div>
  );
}

/* ---------- 中栏 IM 接待 + 右栏 360° 客户/话术/工单/工具面板 ---------- */

function DeskConversationPane({
  teamId,
  convId,
  sseRev,
  members,
  rightOpen,
  isCompact,
  isMobile,
  onToggleRight,
  onBack,
  onUpdated,
}: {
  teamId: string;
  convId: string;
  sseRev: number;
  members: any[];
  rightOpen: boolean;
  isCompact: boolean;
  isMobile: boolean;
  onToggleRight: () => void;
  onBack?: () => void;
  onUpdated: () => void;
}) {
  const conv = useLoad(() => get<any>(`/conversations/${convId}`), [convId]);
  const biz = useLoad(() => get<any>(`/conversations/${convId}/business-context`), [convId]);
  const [text, setText] = useState("");
  const [note, setNote] = useState(false);
  const [pendingImg, setPendingImg] = useState<{ url: string; name?: string } | null>(null);
  const [uploadingImg, setUploadingImg] = useState(false);
  const [invitingCsat, setInvitingCsat] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const { t } = useI18n();
  const [slashIdx, setSlashIdx] = useState(0);
  const [suggesting, setSuggesting] = useState(false);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [translatingIds, setTranslatingIds] = useState<string[]>([]);
  const [autoTranslate, setAutoTranslate] = useState(true);
  const [summarizing, setSummarizing] = useState(false);
  const [replySearch, setReplySearch] = useState("");
  const [ticketModal, setTicketModal] = useState<{ title: string; description: string; priority: string } | null>(null);
  const [faqModal, setFaqModal] = useState<{ question: string; answer: string } | null>(null);
  const [contactForm] = Form.useForm();
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (sseRev > 0) conv.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sseRev]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [conv.data?.messages?.length]);

  useEffect(() => {
    const ct = conv.data?.contact;
    contactForm.setFieldsValue({
      name: ct?.name ?? "",
      phone: ct?.phone ?? "",
      email: ct?.email ?? "",
      company: ct?.attributes?.company ?? "",
      status: ct?.attributes?.status ?? "new",
      note: ct?.attributes?.note ?? ct?.attributes?.message ?? "",
    });
  }, [conv.data?.contact, convId, contactForm]);

  if (!conv.data) {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Loading />
      </div>
    );
  }

  const c = conv.data;
  const st = CONV_STATUS[c.status] ?? { label: c.status, color: "default" };
  const visitorLang: string = String(c.meta?.context?.language ?? "").trim();
  const isForeignVisitor = Boolean(visitorLang) && !/^zh/i.test(visitorLang);
  const sentiment = c.meta?.sentiment?.level as "angry" | "negative" | undefined;
  const looksForeign = (txt: string) => {
    const plain = String(txt || "").replace(/!\[[^\]]*\]\([^)]*\)/g, "");
    const cjk = (plain.match(/[\u4e00-\u9fff]/g) ?? []).length;
    return plain.trim().length > 1 && cjk / Math.max(1, plain.replace(/\s/g, "").length) < 0.2;
  };
  const translateMessages = async (msgs: any[]) => {
    const todo = msgs.filter((m) => !translations[m.id] && m.content?.trim());
    if (!todo.length) return;
    const ids = todo.map((m) => String(m.id));
    setTranslatingIds((x) => [...x, ...ids]);
    const res = await run<{ translations: string[] }>(() =>
      post(`/conversations/${convId}/translate`, { texts: todo.map((m) => m.content.slice(0, 4000)), target: "zh-CN" }),
    );
    setTranslatingIds((x) => x.filter((i) => !ids.includes(i)));
    if (res?.translations) {
      setTranslations((t) => {
        const next = { ...t };
        todo.forEach((m, i) => (next[m.id] = res.translations[i] ?? ""));
        return next;
      });
    }
  };
  const cannedReplies: { id: string; title: string; content: string }[] = c.canned_replies ?? [];
  const filteredReplies = cannedReplies.filter(
    (r) => !replySearch.trim() || r.title.includes(replySearch.trim()) || r.content.includes(replySearch.trim()),
  );
  const slashMatch = !note && text.startsWith("/") ? text.slice(1).toLowerCase() : null;
  const slashMatches =
    slashMatch !== null
      ? cannedReplies.filter((r) => !slashMatch || r.title.toLowerCase().includes(slashMatch) || r.content.toLowerCase().includes(slashMatch)).slice(0, 6)
      : [];

  const setStatus = async (status: string) => {
    const ok = await run(() => post(`/conversations/${convId}/status`, { status }));
    if (ok) {
      conv.reload();
      onUpdated();
    }
  };

  const toggleArchive = async (archived: boolean) => {
    setArchiving(true);
    try {
      const ok = await run(
        () => post(`/conversations/${convId}/archive`, { archived }),
        archived ? t("会话已归档", "Conversation archived") : t("已取消归档", "Conversation unarchived"),
      );
      if (ok) {
        conv.reload();
        onUpdated();
      }
    } finally {
      setArchiving(false);
    }
  };

  const handleImageFile = async (file: File) => {
    setUploadingImg(true);
    const up = await uploadDeskImage(file);
    setUploadingImg(false);
    if (up) setPendingImg(up);
  };

  const sendMessage = async (andClose = false) => {
    const content = [text.trim(), pendingImg ? `![图片](${pendingImg.url})` : ""].filter(Boolean).join("\n");
    if (!content) return;
    const translateTo = !note && isForeignVisitor && autoTranslate ? visitorLang : undefined;
    const ok = await run(() => post(`/conversations/${convId}/messages`, { content, note, translateTo }));
    if (ok) {
      setText("");
      setPendingImg(null);
      if (andClose && !note) {
        await run(() => post(`/conversations/${convId}/status`, { status: "closed" }));
      }
      conv.reload();
      onUpdated();
    }
  };

  const inviteCsat = async () => {
    setInvitingCsat(true);
    const ok = await run(() => post(`/conversations/${convId}/invite-csat`), "已向访客发送满意度评价卡片");
    setInvitingCsat(false);
    if (ok) conv.reload();
  };

  const suggestReply = async () => {
    setSuggesting(true);
    const res = await run<{ draft: string }>(() => post(`/conversations/${convId}/suggest-reply`));
    setSuggesting(false);
    if (res?.draft) {
      setNote(false);
      setText(res.draft);
      toast.ok("已生成 AI 回复草稿");
    }
  };

  const summarize = async () => {
    setSummarizing(true);
    const res = await run<{ summary: string }>(() => post(`/conversations/${convId}/summarize`), "已更新会话摘要");
    setSummarizing(false);
    if (res?.summary) conv.reload();
  };

  const assignTo = async (assigneeId: string | null) => {
    const ok = await run(() => post(`/conversations/${convId}/assign`, { assigneeId }), assigneeId ? "已转派坐席" : "已取消指派");
    if (ok) {
      conv.reload();
      onUpdated();
    }
  };

  const saveTags = async (tags: string[]) => {
    const ok = await run(() => patch(`/conversations/${convId}/meta`, { tags }), "标签已更新");
    if (ok) {
      conv.reload();
      onUpdated();
    }
  };

  const saveContact = async (values: any) => {
    if (c.contact?.id) {
      const ok = await run(() => patch(`/contacts/${c.contact.id}`, values), "客户资料已更新");
      if (ok) {
        conv.reload();
        onUpdated();
      }
    } else {
      const created = await run(() => post(`/projects/${c.project_id}/contacts`, values), "已建立客户档案");
      if (created) {
        conv.reload();
        onUpdated();
      }
    }
  };

  const openTicketModal = () => {
    const recent = (c.messages ?? [])
      .filter((m: any) => m.role !== "system")
      .slice(-6)
      .map((m: any) => `${m.role === "user" ? "访客" : "客服"}：${m.content}`)
      .join("\n");
    setTicketModal({
      title: c.title ? `会话转工单：${c.title}` : `访客 ${c.visitor_id} 跟进工单`,
      description: `${c.summary ? `【会话摘要】\n${c.summary}\n\n` : ""}【对话摘录】\n${recent}`,
      priority: "normal",
    });
  };

  const createTicket = async () => {
    if (!ticketModal?.title.trim()) return toast.err("请填写工单标题");
    const created = await run(
      () =>
        post(`/projects/${c.project_id}/tickets`, {
          ...ticketModal,
          conversationId: convId,
          contactId: c.contact_id ?? null,
        }),
      "服务工单已创建",
    );
    if (created) {
      setTicketModal(null);
      conv.reload();
    }
  };

  const exportMd = () => {
    const lines = (c.messages ?? []).map((m: any) => {
      const who =
        m.role === "user" ? "访客" : m.role === "assistant" ? "AI" : m.role === "human_agent" ? m.meta?.nickname || "坐席" : "系统";
      return `### ${who} (${fmtTime(m.created_at)})\n\n${m.content}`;
    });
    const md = `# 会话记录：${c.contact?.name || c.title || c.visitor_id}\n\n` + lines.join("\n\n---\n\n");
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `desk-${convId.slice(0, 8)}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div style={{ flex: 1, minWidth: 0, display: "flex", height: "100%" }}>
      {/* 中栏对话区域 */}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", background: "#fff" }}>
        <div
          style={{
            padding: isMobile ? "8px 12px" : "10px 16px",
            borderBottom: "1px solid #e2e8f0",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <Space wrap size={6} style={{ minWidth: 0 }}>
            {onBack && (
              <Button size="small" onClick={onBack}>
                ← {t("队列", "Queue")}
              </Button>
            )}
            <Text strong ellipsis style={{ fontSize: isMobile ? 14 : 15, maxWidth: isMobile ? 140 : 240 }}>
              {c.contact?.name || c.title || c.visitor_id}
            </Text>
            <Tag color={st.color} style={{ marginInlineEnd: 0 }}>{st.label}</Tag>
            {!isMobile && c.project_name && <Tag>{c.project_name}</Tag>}
            {!isMobile && c.channel_name && <Tag color="blue">{c.channel_name}</Tag>}
          </Space>

          {isMobile ? (
            <Space size={6}>
              {c.status !== "human" && c.status !== "closed" && (
                <Button type="primary" size="small" onClick={() => setStatus("human")}>
                  {t("接管", "Take Over")}
                </Button>
              )}
              {c.status === "human" && (
                <Button size="small" onClick={() => setStatus("ai")}>
                  {t("交回 AI", "To AI")}
                </Button>
              )}
              <Button size="small" icon={<IdcardOutlined />} onClick={onToggleRight}>
                {t("客户", "Info")}
              </Button>
              <Dropdown
                trigger={["click"]}
                menu={{
                  items: [
                    { key: "sum", icon: <FileTextOutlined />, label: t("AI 摘要", "AI Summary"), onClick: summarize },
                    ...(c.status !== "closed" && !c.meta?.csat
                      ? [{ key: "csat", icon: <StarOutlined />, label: t("邀请评价", "Invite CSAT"), onClick: inviteCsat }]
                      : []),
                    { key: "ticket", icon: <ProfileOutlined />, label: t("建工单", "New Ticket"), onClick: openTicketModal },
                    { key: "export", icon: <DownloadOutlined />, label: t("导出记录", "Export MD"), onClick: exportMd },
                    {
                      key: "archive",
                      icon: <InboxOutlined />,
                      label: c.archived_at ? t("取消归档", "Unarchive") : t("归档会话", "Archive"),
                      onClick: () => toggleArchive(!c.archived_at),
                    },
                    ...(c.status !== "closed"
                      ? [{ key: "close", icon: <CloseOutlined />, label: t("结束会话", "Close"), danger: true, onClick: () => setStatus("closed") }]
                      : []),
                  ],
                }}
              >
                <Button size="small" icon={<MoreOutlined />} />
              </Dropdown>
            </Space>
          ) : (
            <Space wrap size={6}>
              <Select
                size="small"
                allowClear
                placeholder="指派同事"
                style={{ width: 136 }}
                value={c.assignee_id || undefined}
                onChange={(v) => assignTo(v ?? null)}
                options={members.map((m) => ({
                  value: m.id,
                  label: (
                    <Space size={6}>
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background: PRESENCE_META[m.status as PresenceStatus]?.color ?? "#94a3b8",
                          display: "inline-block",
                        }}
                      />
                      <span>{m.nickname}</span>
                      <span style={{ color: "#94a3b8", fontSize: 11 }}>({m.active_conversations ?? 0})</span>
                    </Space>
                  ),
                }))}
              />
              <Button size="small" icon={<FileTextOutlined />} loading={summarizing} onClick={summarize}>
                AI 摘要
              </Button>
              {sentiment && (
                <Tooltip title={`命中：${(c.meta?.sentiment?.hits ?? []).join("、")}`}>
                  <Tag color={sentiment === "angry" ? "red" : "orange"} style={{ marginInlineEnd: 0 }}>
                    {sentiment === "angry" ? "访客强烈不满" : "访客不满"}
                  </Tag>
                </Tooltip>
              )}
              {c.meta?.csat ? (
                <Tooltip title={c.meta.csat.comment || (c.meta.csat.tags?.join("、") ?? "访客已评价")}>
                  <Tag color="gold" icon={<StarOutlined />} style={{ marginInlineEnd: 0, cursor: "default" }}>
                    已评 {c.meta.csat.score}★
                  </Tag>
                </Tooltip>
              ) : (
                c.status !== "closed" && (
                  <Button size="small" icon={<StarOutlined />} loading={invitingCsat} onClick={inviteCsat}>
                    邀请评价
                  </Button>
                )
              )}
              <Button size="small" icon={<ProfileOutlined />} onClick={openTicketModal}>
                {t("建工单", "New Ticket")}
              </Button>
              <Button size="small" icon={<DownloadOutlined />} onClick={exportMd} />
              {c.status !== "human" && c.status !== "closed" && (
                <Button type="primary" size="small" onClick={() => setStatus("human")}>
                  {t("立即接管", "Take Over")}
                </Button>
              )}
              {c.status === "human" && (
                <Button size="small" onClick={() => setStatus("ai")}>
                  {t("交回 AI", "Return to AI")}
                </Button>
              )}
              {c.status !== "closed" && (
                <Button size="small" danger onClick={() => setStatus("closed")}>
                  {t("结束", "Close")}
                </Button>
              )}
              <Button size="small" icon={<InboxOutlined />} loading={archiving} onClick={() => toggleArchive(!c.archived_at)}>
                {c.archived_at ? t("取消归档", "Unarchive") : t("归档", "Archive")}
              </Button>
              {isCompact ? (
                <Button size="small" icon={<IdcardOutlined />} onClick={onToggleRight}>
                  {t("客户/订单", "Context")}
                </Button>
              ) : (
                <Button size="small" icon={rightOpen ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />} onClick={onToggleRight} />
              )}
            </Space>
          )}
        </div>

        {c.archived_at && (
          <Alert
            type="warning"
            showIcon
            icon={<InboxOutlined />}
            style={{ borderRadius: 0, borderLeft: 0, borderRight: 0, padding: "6px 16px" }}
            message={
              <Text style={{ fontSize: 12.5 }}>
                {t("该会话已归档", "Conversation archived")}（{fmtTime(c.archived_at)} ·{" "}
                {c.archive_reason || t("系统整理归档", "Archived")}）
              </Text>
            }
            action={
              <Button size="small" loading={archiving} onClick={() => toggleArchive(false)}>
                {t("取消归档", "Unarchive")}
              </Button>
            }
          />
        )}

        {c.summary && (
          <Alert
            type="info"
            showIcon
            icon={<FileTextOutlined />}
            style={{ borderRadius: 0, borderLeft: 0, borderRight: 0, padding: "8px 16px" }}
            message={<Text strong style={{ fontSize: 12.5 }}>AI 会话摘要</Text>}
            description={<div className="ld-md-compact"><Markdown>{c.summary}</Markdown></div>}
          />
        )}

        <div ref={scrollRef} className="ld-chat-scroll">
          {(c.messages ?? []).map((m: any, idx: number) => {
            if (m.role === "system") {
              return (
                <div key={m.id} style={{ textAlign: "center" }}>
                  <Tag>{m.content}</Tag>
                </div>
              );
            }
            if (m.role === "note") {
              return (
                <div key={m.id} style={{ maxWidth: 520, margin: "0 auto" }}>
                  <Alert type="warning" message={`内部备注（${m.meta?.nickname ?? "成员"}）：${m.content}`} />
                </div>
              );
            }
            const isVisitor = m.role === "user";
            const fb = m.meta?.feedback;
            const prevQuestion = [...c.messages.slice(0, idx)].reverse().find((x: any) => x.role === "user")?.content ?? "";
            return (
              <div key={m.id} style={{ display: "flex", flexDirection: "column", alignItems: isVisitor ? "flex-start" : "flex-end" }}>
                <Space size={6} style={{ marginBottom: 4 }}>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {isVisitor ? "访客" : m.role === "assistant" ? "AI" : m.meta?.nickname || "坐席"} · {fmtTime(m.created_at)}
                  </Text>
                  {fb?.rating === "up" && (
                    <Tag color="success" icon={<LikeOutlined />} style={{ fontSize: 11, lineHeight: "16px", marginInlineEnd: 0 }}>
                      好评
                    </Tag>
                  )}
                  {fb?.rating === "down" && (
                    <Tag color="error" icon={<DislikeOutlined />} style={{ fontSize: 11, lineHeight: "16px", marginInlineEnd: 0 }}>
                      差评{fb.reason ? `：${fb.reason}` : ""}
                    </Tag>
                  )}
                </Space>
                <div className={`ld-bubble ${isVisitor ? "ld-bubble-bot" : m.role === "assistant" ? "ld-bubble-user" : "ld-bubble-human"}`}>
                  <ChatMessageContent content={m.content} isVisitor={isVisitor} />
                </div>
                {translations[m.id] && (
                  <div
                    style={{
                      maxWidth: "80%",
                      marginTop: 4,
                      fontSize: 12.5,
                      color: "#334155",
                      background: "#f1f5f9",
                      borderRadius: 8,
                      padding: "6px 10px",
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    <TranslationOutlined style={{ color: "#64748b", marginRight: 6 }} />
                    {translations[m.id]}
                  </div>
                )}
                {m.role === "human_agent" && m.meta?.original && (
                  <Text type="secondary" style={{ fontSize: 11.5, maxWidth: "80%", marginTop: 2 }}>
                    中文原文：{m.meta.original}
                  </Text>
                )}
                {(isVisitor || m.role === "assistant") && !translations[m.id] && looksForeign(m.content) && (
                  <Button
                    type="link"
                    size="small"
                    icon={<TranslationOutlined />}
                    loading={translatingIds.includes(String(m.id))}
                    style={{ fontSize: 11.5, paddingInline: 4, height: 22, color: "#64748b" }}
                    onClick={() => translateMessages([m])}
                  >
                    翻译
                  </Button>
                )}
                {m.role === "assistant" && (
                  <Button
                    type="link"
                    size="small"
                    icon={<BookOutlined />}
                    style={{ fontSize: 11.5, paddingInline: 4, height: 22, color: "#64748b" }}
                    onClick={() => setFaqModal({ question: prevQuestion || c.title || "", answer: m.content })}
                  >
                    沉淀为 FAQ
                  </Button>
                )}
              </div>
            );
          })}
        </div>

        {c.status !== "closed" ? (
          <div style={{ padding: 12, borderTop: "1px solid #e2e8f0", background: "#fff" }}>
            <div style={{ marginBottom: 8, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Segmented
                size="small"
                value={note ? "note" : "reply"}
                onChange={(v) => setNote(v === "note")}
                options={[
                  { value: "reply", label: "回复访客" },
                  { value: "note", label: "内部备注（仅团队可见）" },
                ]}
              />
              <Space size={6} wrap>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void handleImageFile(f);
                  }}
                />
                <Button size="small" icon={<PictureOutlined />} loading={uploadingImg} onClick={() => fileRef.current?.click()}>
                  发图片
                </Button>
                <Button size="small" icon={<ThunderboltOutlined />} loading={suggesting} onClick={suggestReply}>
                  AI 帮写回复
                </Button>
                <Dropdown
                  menu={{
                    items: cannedReplies.length
                      ? cannedReplies.map((r) => ({
                          key: r.id,
                          label: r.title,
                          onClick: () => setText((prev) => (prev ? `${prev}\n${r.content}` : r.content)),
                        }))
                      : [{ key: "empty", disabled: true, label: "请在项目概览设置快捷话术" }],
                  }}
                >
                  <Button size="small">快捷话术 (/)</Button>
                </Dropdown>
              </Space>
            </div>
            {pendingImg && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, padding: "6px 10px", background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0" }}>
                <img src={pendingImg.url} alt="" style={{ width: 38, height: 38, borderRadius: 6, objectFit: "cover" }} />
                <Text type="secondary" ellipsis style={{ flex: 1, fontSize: 12 }}>
                  {pendingImg.name || "待发送图片"}
                </Text>
                <Button size="small" type="text" icon={<CloseOutlined />} onClick={() => setPendingImg(null)} />
              </div>
            )}
            <div style={{ position: "relative" }}>
              {slashMatches.length > 0 && (
                <div className="ld-slash-menu">
                  <div style={{ fontSize: 11, color: "#64748b", padding: "4px 10px 2px" }}>选择快捷话术（↑↓ 切换，Enter 填入，Esc 关闭）</div>
                  {slashMatches.map((r, i) => (
                    <div
                      key={r.id}
                      className={`ld-slash-item${i === Math.min(slashIdx, slashMatches.length - 1) ? " active" : ""}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setText(r.content);
                        setSlashIdx(0);
                      }}
                    >
                      <Text strong style={{ fontSize: 12.5 }}>{r.title}</Text>
                      <Text type="secondary" ellipsis style={{ fontSize: 11.5 }}>{r.content}</Text>
                    </div>
                  ))}
                </div>
              )}
              <Input.TextArea
                autoSize={{ minRows: 2, maxRows: 5 }}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setSlashIdx(0);
                }}
                onPaste={(e) => {
                  const items = e.clipboardData?.items;
                  if (!items) return;
                  for (const it of items) {
                    if (it.type.startsWith("image/")) {
                      const f = it.getAsFile();
                      if (f) {
                        e.preventDefault();
                        void handleImageFile(f);
                        break;
                      }
                    }
                  }
                }}
                onKeyDown={(e) => {
                  if (slashMatches.length > 0) {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setSlashIdx((i) => (i + 1) % slashMatches.length);
                      return;
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setSlashIdx((i) => (i - 1 + slashMatches.length) % slashMatches.length);
                      return;
                    }
                    if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      const picked = slashMatches[Math.min(slashIdx, slashMatches.length - 1)];
                      if (picked) setText(picked.content);
                      setSlashIdx(0);
                      return;
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setText("");
                      return;
                    }
                  }
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey || (!e.shiftKey && !e.nativeEvent.isComposing))) {
                    e.preventDefault();
                    sendMessage(false);
                  }
                }}
                placeholder={note ? "输入内部备注（仅同事可见，不会发送给访客）" : "输入回复，/ 呼出话术，支持 Ctrl+V 粘贴截图，Enter 发送"}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 8 }}>
              {!note && isForeignVisitor ? (
                <Space size={6}>
                  <Switch size="small" checked={autoTranslate} onChange={setAutoTranslate} />
                  <Text type="secondary" style={{ fontSize: 11.5 }}>
                    用中文写，自动翻译成访客语言（{visitorLang}）发送
                  </Text>
                  <Button
                    type="link"
                    size="small"
                    style={{ fontSize: 11.5, paddingInline: 2 }}
                    onClick={() => translateMessages((c.messages ?? []).filter((m: any) => m.role === "user" && looksForeign(m.content)))}
                  >
                    翻译全部访客消息
                  </Button>
                </Space>
              ) : (
                <Text type="secondary" style={{ fontSize: 11.5 }}>
                  {note ? "内部备注不会展示给访客" : "输入 / 快速插入话术 · Cmd/Ctrl+Enter 或 Enter 发送"}
                </Text>
              )}
              <Space size={8}>
                {!note && (
                  <Button size="small" onClick={() => sendMessage(true)}>
                    发送并结束会话
                  </Button>
                )}
                <Button type="primary" size="small" icon={<SendOutlined />} onClick={() => sendMessage(false)}>
                  {note ? "保存备注" : "发送回复"}
                </Button>
              </Space>
            </div>
          </div>
        ) : (
          <div style={{ padding: "10px 16px", borderTop: "1px solid #e2e8f0", background: "#f8fafc", textAlign: "center", color: "#64748b", fontSize: 13 }}>
            该会话已结束，可点击上方工具栏或右上新建工单跟进后续事项。
          </div>
        )}
      </div>

      {/* 右栏 360° 信息侧栏（桌面常驻 / 移动端 Drawer） */}
      <DeskRightContainer isCompact={isCompact} isMobile={isMobile} open={rightOpen} onClose={onToggleRight}>
          <Tabs
            size="small"
            defaultActiveKey="business"
            style={{ height: "100%", display: "flex", flexDirection: "column" }}
            tabBarStyle={{ paddingInline: 12, marginBottom: 0 }}
            items={[
              {
                key: "business",
                label: `业务/订单${biz.data?.orders?.length ? ` (${biz.data.orders.length})` : ""}`,
                children: (
                  <div style={{ padding: 14, overflowY: "auto", maxHeight: isCompact ? "calc(100dvh - 110px)" : "calc(100vh - 110px)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                      <Space size={6}>
                        <Tag color={biz.data?.source === "live" ? "success" : biz.data?.source === "synced" ? "processing" : biz.data?.source === "error" ? "error" : "default"}>
                          {biz.data?.source === "live"
                            ? `实时接口 (${biz.data.latencyMs ?? 0}ms)`
                            : biz.data?.source === "synced"
                              ? "已同步快照"
                              : biz.data?.source === "error"
                                ? "接口异常"
                                : "未配置外部 API"}
                        </Tag>
                      </Space>
                      <Button size="small" icon={<ReloadOutlined />} loading={biz.loading} onClick={biz.reload}>
                        刷新
                      </Button>
                    </div>

                    {biz.data?.error && (
                      <Alert type="warning" showIcon message="业务接口调用失败" description={biz.data.error} style={{ marginBottom: 10 }} />
                    )}

                    {!biz.data?.configured && !biz.data?.customer && !(biz.data?.orders?.length ?? 0) && (
                      <Card size="small" style={{ background: "#f8fafc", marginBottom: 12 }}>
                        <Paragraph style={{ fontSize: 12.5, color: "#475569", marginBottom: 10 }}>
                          对接您内部系统的客户/订单接口后，坐席可在右侧直接查看该客户的会员等级、账户余额与最新订单物流。
                        </Paragraph>
                        <Link to={`/t/${teamId}/p/${c.project_id}/integrations`}>
                          <Button size="small" type="primary" block>
                            前往配置「业务对接 / API」
                          </Button>
                        </Link>
                      </Card>
                    )}

                    {biz.data?.customer && (
                      <Card
                        size="small"
                        style={{ marginBottom: 12 }}
                        title={
                          <Space size={6}>
                            <UserOutlined />
                            <span>{biz.data.customer.name || "内部系统客户"}</span>
                            {biz.data.customer.tier && <Tag color="gold">{biz.data.customer.tier}</Tag>}
                          </Space>
                        }
                        extra={
                          biz.data.customer.profileUrl && (
                            <a href={biz.data.customer.profileUrl} target="_blank" rel="noreferrer">
                              <ExportOutlined />
                            </a>
                          )
                        }
                      >
                        <Space direction="vertical" size={4} style={{ width: "100%", fontSize: 12.5 }}>
                          {biz.data.customer.id && (
                            <div>
                              <Text type="secondary">外部 ID：</Text>
                              <Text code copyable>{biz.data.customer.id}</Text>
                            </div>
                          )}
                          {(biz.data.customer.balance != null || biz.data.customer.points != null) && (
                            <div style={{ display: "flex", gap: 14, flexWrap: "wrap", padding: "6px 8px", background: "#f8fafc", borderRadius: 6, margin: "4px 0" }}>
                              {biz.data.customer.balance != null && (
                                <span>
                                  余额：<Text strong>{String(biz.data.customer.balance)}</Text>
                                </span>
                              )}
                              {biz.data.customer.points != null && (
                                <span>
                                  积分：<Text strong>{String(biz.data.customer.points)}</Text>
                                </span>
                              )}
                            </div>
                          )}
                          {biz.data.customer.registeredAt && (
                            <div>
                              <Text type="secondary">注册时间：</Text>
                              <span>{biz.data.customer.registeredAt}</span>
                            </div>
                          )}
                          {biz.data.customer.fields &&
                            Object.entries(biz.data.customer.fields).map(([fk, fv]) => (
                              <div key={fk}>
                                <Text type="secondary">{fk}：</Text>
                                <span>{String(fv ?? "-")}</span>
                              </div>
                            ))}
                        </Space>
                      </Card>
                    )}

                    <div style={{ fontSize: 12.5, fontWeight: 600, color: "#0f172a", marginBottom: 8 }}>
                      <ShoppingOutlined style={{ marginRight: 6, color: "#4f46e5" }} />
                      关联订单记录（{biz.data?.orders?.length ?? 0}）
                    </div>

                    {!(biz.data?.orders?.length ?? 0) ? (
                      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无外部系统订单数据" />
                    ) : (
                      <Space direction="vertical" size={10} style={{ width: "100%" }}>
                        {biz.data.orders.map((o: any) => (
                          <Card key={o.orderNo} size="small" style={{ background: "#f8fafc" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 4 }}>
                              <Text code copyable style={{ fontSize: 12 }}>{o.orderNo}</Text>
                              <Tag color={o.statusColor || "blue"} style={{ marginInlineEnd: 0 }}>{o.status}</Tag>
                            </div>
                            {o.title && (
                              <Text strong style={{ fontSize: 12.5, display: "block", marginBottom: 4 }}>
                                {o.title}
                              </Text>
                            )}
                            <div style={{ fontSize: 12, color: "#64748b", display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 4 }}>
                              {o.amount != null && <span>金额：<Text strong>{String(o.amount)}</Text></span>}
                              {o.createdAt && <span>{o.createdAt}</span>}
                            </div>
                            {o.trackingNo && (
                              <div style={{ fontSize: 12, marginTop: 4 }}>
                                物流单号：<Text code copyable>{o.trackingNo}</Text>
                              </div>
                            )}
                            {Array.isArray(o.items) && o.items.length > 0 && (
                              <div style={{ fontSize: 11.5, color: "#475569", marginTop: 6, paddingTop: 6, borderTop: "1px dashed #cbd5e1" }}>
                                {o.items.map((it: any, idx: number) => (
                                  <div key={idx}>
                                    • {it.name}{it.qty ? ` ×${it.qty}` : ""}{it.price != null ? ` (${it.price})` : ""}
                                  </div>
                                ))}
                              </div>
                            )}
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                              <Button
                                size="small"
                                type="link"
                                style={{ padding: 0, height: 22 }}
                                onClick={() =>
                                  setText((prev) =>
                                    `${prev ? `${prev}\n` : ""}订单 ${o.orderNo}${o.title ? `（${o.title}）` : ""}当前状态为「${o.status}」${o.trackingNo ? `，物流单号：${o.trackingNo}` : ""}。`,
                                  )
                                }
                              >
                                插入回复
                              </Button>
                              <Button
                                size="small"
                                type="link"
                                style={{ padding: 0, height: 22 }}
                                onClick={() =>
                                  setTicketModal({
                                    title: `订单异常跟进：${o.orderNo}`,
                                    description: `关联订单号：${o.orderNo}\n商品/标题：${o.title || "-"}\n订单状态：${o.status}\n金额：${o.amount ?? "-"}\n物流单号：${o.trackingNo || "-"}`,
                                    priority: "normal",
                                  })
                                }
                              >
                                转工单
                              </Button>
                              {o.detailUrl && (
                                <a href={o.detailUrl} target="_blank" rel="noreferrer" style={{ fontSize: 12, lineHeight: "22px" }}>
                                  查看详情 ↗
                                </a>
                              )}
                            </div>
                          </Card>
                        ))}
                      </Space>
                    )}

                    {Array.isArray(biz.data?.actions) && biz.data.actions.length > 0 && (
                      <div style={{ marginTop: 12, display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {biz.data.actions.map((act: any) => (
                          <a key={act.label} href={act.url} target="_blank" rel="noreferrer">
                            <Button size="small" icon={<ExportOutlined />}>
                              {act.label}
                            </Button>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: "profile",
                label: "客户资料",
                children: (
                  <div style={{ padding: 14, overflowY: "auto", maxHeight: isCompact ? "calc(100dvh - 110px)" : "calc(100vh - 110px)" }}>
                    <div style={{ marginBottom: 14 }}>
                      <Text strong style={{ fontSize: 12.5, display: "block", marginBottom: 6 }}>
                        会话标签
                      </Text>
                      <Select
                        mode="tags"
                        size="small"
                        style={{ width: "100%" }}
                        placeholder="输入标签回车"
                        value={Array.isArray(c.tags) ? c.tags : []}
                        onChange={saveTags}
                        options={[
                          { value: "高意向", label: "高意向" },
                          { value: "VIP客户", label: "VIP客户" },
                          { value: "售后退款", label: "售后退款" },
                          { value: "技术故障", label: "技术故障" },
                          { value: "企业咨询", label: "企业咨询" },
                        ]}
                      />
                    </div>

                    <div style={{ marginBottom: 10, fontSize: 12, color: "#64748b" }}>
                      访客标识：<Text code>{c.visitor_id}</Text>
                    </div>

                    <Card
                      size="small"
                      style={{ background: "#f8fafc", marginBottom: 14 }}
                      title={<Space size={6}><GlobalOutlined /><span>{t("访客来源与会话环境", "Visitor Source & Environment")}</span></Space>}
                    >
                      <Space direction="vertical" size={4} style={{ width: "100%", fontSize: 12 }}>
                        <div>
                          <Text type="secondary">{t("接入渠道：", "Channel: ")}</Text>
                          <span>{c.channel_name || "-"}</span>
                        </div>
                        {c.meta?.context?.ip && (
                          <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                            <Text type="secondary">{t("来源 IP：", "Source IP: ")}</Text>
                            <Text code copyable={{ text: c.meta.context.ip }} style={{ fontSize: 11.5 }}>
                              {c.meta.context.ip}
                            </Text>
                            {c.meta.context.geo && <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>{c.meta.context.geo}</Tag>}
                          </div>
                        )}
                        {c.meta?.context?.language && (
                          <div>
                            <Text type="secondary">{t("语言环境：", "Language: ")}</Text>
                            <Tag color="blue" style={{ marginInlineEnd: 0, fontSize: 11 }}>{c.meta.context.language}</Tag>
                          </div>
                        )}
                        {c.meta?.context?.timezone && (
                          <div>
                            <Text type="secondary">{t("时区：", "Timezone: ")}</Text>
                            <span>{c.meta.context.timezone}</span>
                          </div>
                        )}
                        {c.meta?.context?.device && (
                          <div>
                            <Text type="secondary">{t("终端环境：", "Device: ")}</Text>
                            <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>{c.meta.context.device}</Tag>
                          </div>
                        )}
                        {c.meta?.context?.screen && (
                          <div>
                            <Text type="secondary">{t("分辨率：", "Screen: ")}</Text>
                            <span>{c.meta.context.screen}</span>
                          </div>
                        )}
                        {c.meta?.context?.pageUrl && (
                          <div>
                            <Text type="secondary">{t("来源页面：", "Page: ")}</Text>
                            <a href={c.meta.context.pageUrl} target="_blank" rel="noreferrer" style={{ wordBreak: "break-all" }}>
                              {c.meta.context.pageTitle || c.meta.context.pageUrl}
                            </a>
                          </div>
                        )}
                        {c.meta?.context?.referrer && (
                          <div>
                            <Text type="secondary">{t("前导来源：", "Referrer: ")}</Text>
                            <Text ellipsis={{ tooltip: c.meta.context.referrer }} style={{ maxWidth: 200 }}>
                              {c.meta.context.referrer}
                            </Text>
                          </div>
                        )}
                        <div>
                          <Text type="secondary">{t("发起时间：", "Started: ")}</Text>
                          <span>{fmtTime(c.created_at)}</span>
                        </div>
                        {c.archived_at && (
                          <div>
                            <Text type="secondary">{t("归档时间：", "Archived: ")}</Text>
                            <span>{fmtTime(c.archived_at)}</span>
                          </div>
                        )}
                        {c.meta?.csat && (
                          <div>
                            <Text type="secondary">{t("客户评价：", "CSAT: ")}</Text>
                            <Tag color="gold" style={{ marginInlineEnd: 0 }}>
                              {"★".repeat(c.meta.csat.score)}（{c.meta.csat.score}分）
                            </Tag>
                            {c.meta.csat.comment && <div style={{ color: "#475569", marginTop: 2 }}>“{c.meta.csat.comment}”</div>}
                          </div>
                        )}
                      </Space>
                    </Card>

                    <Form form={contactForm} layout="vertical" size="small" onFinish={saveContact}>
                      <Form.Item name="name" label="客户姓名" rules={[{ required: true, message: "请输入姓名" }]}>
                        <Input placeholder="访客姓名" />
                      </Form.Item>
                      <Form.Item name="phone" label="手机 / 微信号">
                        <Input placeholder="手机号或微信号" />
                      </Form.Item>
                      <Form.Item name="email" label="邮箱">
                        <Input placeholder="name@company.com" />
                      </Form.Item>
                      <Form.Item name="company" label="公司 / 团队">
                        <Input placeholder="企业名称" />
                      </Form.Item>
                      <Form.Item name="status" label="跟进阶段">
                        <Select options={Object.entries(LEAD_STATUS).map(([k, v]) => ({ value: k, label: v.label }))} />
                      </Form.Item>
                      <Form.Item name="note" label="客户备注">
                        <Input.TextArea rows={3} placeholder="记录关键诉求或偏好..." />
                      </Form.Item>
                      <Button type="primary" htmlType="submit" block>
                        {c.contact?.id ? "保存客户档案" : "归档到 CRM 客户"}
                      </Button>
                    </Form>
                  </div>
                ),
              },
              {
                key: "replies",
                label: "快捷话术",
                children: (
                  <div style={{ padding: 14, overflowY: "auto", maxHeight: isCompact ? "calc(100dvh - 110px)" : "calc(100vh - 110px)" }}>
                    <Input.Search
                      size="small"
                      allowClear
                      placeholder="搜索话术关键词"
                      style={{ marginBottom: 10 }}
                      value={replySearch}
                      onChange={(e) => setReplySearch(e.target.value)}
                    />
                    {!filteredReplies.length ? (
                      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无预设快捷话术" />
                    ) : (
                      <Space direction="vertical" size={8} style={{ width: "100%" }}>
                        {filteredReplies.map((r) => (
                          <Card key={r.id} size="small" style={{ background: "#f8fafc" }}>
                            <Text strong style={{ fontSize: 13, display: "block", marginBottom: 4 }}>
                              {r.title}
                            </Text>
                            <Paragraph type="secondary" ellipsis={{ rows: 3 }} style={{ fontSize: 12, marginBottom: 8 }}>
                              {r.content}
                            </Paragraph>
                            <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setText((p) => (p ? `${p}\n${r.content}` : r.content))}>
                              填入回复框
                            </Button>
                          </Card>
                        ))}
                      </Space>
                    )}
                  </div>
                ),
              },
              {
                key: "tickets",
                label: `工单 (${c.tickets?.length ?? 0})`,
                children: (
                  <div style={{ padding: 14, overflowY: "auto", maxHeight: isCompact ? "calc(100dvh - 110px)" : "calc(100vh - 110px)" }}>
                    <Button type="dashed" block icon={<PlusOutlined />} style={{ marginBottom: 12 }} onClick={openTicketModal}>
                      为此会话新建工单
                    </Button>
                    {!(c.tickets?.length ?? 0) ? (
                      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无关联工单" />
                    ) : (
                      <Space direction="vertical" size={8} style={{ width: "100%" }}>
                        {c.tickets.map((t: any) => (
                          <Card key={t.id} size="small">
                            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                              <Text code>{t.ticket_no}</Text>
                              <Tag color={TICKET_STATUS[t.status]?.color}>{TICKET_STATUS[t.status]?.label ?? t.status}</Tag>
                            </div>
                            <Text strong style={{ fontSize: 13 }}>
                              {t.title}
                            </Text>
                            <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 4 }}>
                              {PRIO_META[t.priority]?.label ?? t.priority} · {t.assignee_name || "未指派"} · {fmtTime(t.created_at)}
                            </div>
                          </Card>
                        ))}
                      </Space>
                    )}
                  </div>
                ),
              },
              {
                key: "tools",
                label: `工具 (${c.tool_calls?.length ?? 0})`,
                children: (
                  <div style={{ padding: "14px 14px 80px", overflowY: "auto", maxHeight: isCompact ? "calc(100dvh - 110px)" : "calc(100vh - 110px)" }}>
                    <ToolCallList items={c.tool_calls} fmtTime={fmtTime} emptyText="暂无工具调用日志" />
                  </div>
                ),
              },
            ]}
          />
      </DeskRightContainer>

      <Modal open={ticketModal !== null} onCancel={() => setTicketModal(null)} onOk={createTicket} title="创建服务工单" okText="立即创建" width={540}>
        {ticketModal && (
          <Form layout="vertical">
            <Form.Item label="工单标题">
              <Input value={ticketModal.title} onChange={(e) => setTicketModal({ ...ticketModal, title: e.target.value })} />
            </Form.Item>
            <Form.Item label="优先级">
              <Select
                value={ticketModal.priority}
                onChange={(v) => setTicketModal({ ...ticketModal, priority: v })}
                options={Object.entries(PRIO_META).map(([k, v]) => ({ value: k, label: v.label }))}
              />
            </Form.Item>
            <Form.Item label="工单描述">
              <Input.TextArea rows={5} value={ticketModal.description} onChange={(e) => setTicketModal({ ...ticketModal, description: e.target.value })} />
            </Form.Item>
          </Form>
        )}
      </Modal>

      <Modal
        open={faqModal !== null}
        onCancel={() => setFaqModal(null)}
        onOk={async () => {
          if (!faqModal?.question.trim() || !faqModal?.answer.trim()) return toast.err("请填写问题与标准答案");
          const ok = await run(() => post(`/projects/${c.project_id}/faq-from-chat`, faqModal), "已写入项目默认知识库");
          if (ok) setFaqModal(null);
        }}
        title="沉淀为知识库 FAQ"
        okText="写入知识库"
        width={580}
      >
        {faqModal && (
          <Form layout="vertical">
            <Form.Item label="标准问题">
              <Input value={faqModal.question} onChange={(e) => setFaqModal({ ...faqModal, question: e.target.value })} />
            </Form.Item>
            <Form.Item label="标准答案">
              <Input.TextArea rows={6} value={faqModal.answer} onChange={(e) => setFaqModal({ ...faqModal, answer: e.target.value })} />
            </Form.Item>
          </Form>
        )}
      </Modal>
    </div>
  );
}

/* ---------- 右栏 360° 容器（桌面侧栏 / 紧凑与移动端 Drawer） ---------- */

function DeskRightContainer({
  isCompact,
  isMobile,
  open,
  onClose,
  children,
}: {
  isCompact: boolean;
  isMobile: boolean;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  if (isCompact) {
    return (
      <Drawer
        open={open}
        onClose={onClose}
        placement="right"
        width={isMobile ? "100%" : 380}
        styles={{ body: { padding: 0 } }}
        title="客户 360° 与业务订单"
      >
        {children}
      </Drawer>
    );
  }
  if (!open) return null;
  return <aside className="ld-desk-right">{children}</aside>;
}

/* ---------- 跨项目服务工单视图 ---------- */

function DeskTicketsView({
  teamId,
  projects,
  members,
  isMobile,
  onOpenConv,
}: {
  teamId: string;
  projects: any[];
  members: any[];
  isMobile: boolean;
  onOpenConv: (convId: string) => void;
}) {
  const [scope, setScope] = useState<"all" | "mine" | "open" | "overdue">("all");
  const [projectId, setProjectId] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [kw, setKw] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [active, setActive] = useState<any>(null);
  const [commentText, setCommentText] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [form] = Form.useForm();
  const nowMs = Date.now();

  const list = useLoad(() => {
    const ps = new URLSearchParams();
    if (scope === "mine") ps.set("mine", "1");
    if (scope === "open") ps.set("status", "open");
    if (scope === "overdue") ps.set("overdue", "1");
    if (projectId) ps.set("projectId", projectId);
    if (priorityFilter) ps.set("priority", priorityFilter);
    if (assigneeFilter) ps.set("assigneeId", assigneeFilter);
    if (kw.trim()) ps.set("q", kw.trim());
    return get<any[]>(`/teams/${teamId}/desk/tickets?${ps.toString()}`);
  }, [teamId, scope, projectId, priorityFilter, assigneeFilter, kw]);

  const rows = list.data ?? [];
  const kpi = useMemo(() => {
    let open = 0;
    let prog = 0;
    let overdue = 0;
    let done = 0;
    for (const t of rows) {
      if (t.status === "open") open += 1;
      else if (t.status === "in_progress") prog += 1;
      else done += 1;
      if (formatTicketSla(t, nowMs).overdue) overdue += 1;
    }
    return { open, prog, overdue, done };
  }, [rows, nowMs]);

  const memberOpts = members.map((m) => ({ value: m.id, label: m.nickname }));

  const updateTicket = async (id: string, data: any) => {
    const updated = await run(() => patch(`/tickets/${id}`, data), "工单已更新");
    if (updated) {
      list.reload();
      setActive((cur: any) => (cur?.id === id ? { ...cur, ...updated } : cur));
    }
  };

  const runBatch = async (payload: { status?: string; assigneeId?: string | null }) => {
    if (!selectedIds.length) return;
    setBatchBusy(true);
    const res = await run(() => post(`/teams/${teamId}/desk/tickets/batch`, { ids: selectedIds, ...payload }), `已批量更新 ${selectedIds.length} 张工单`);
    setBatchBusy(false);
    if (res) {
      setSelectedIds([]);
      list.reload();
    }
  };

  const exportCsv = () => {
    if (!rows.length) return toast.err("当前列表暂无工单可导出");
    downloadCsv(
      `tickets-${new Date().toISOString().slice(0, 10)}.csv`,
      ["工单号", "项目", "标题", "状态", "优先级", "客户", "处理人", "SLA状态", "创建时间"],
      rows.map((r) => [
        r.ticket_no,
        r.project_name || "-",
        r.title,
        TICKET_STATUS[r.status]?.label ?? r.status,
        PRIO_META[r.priority]?.label ?? r.priority,
        r.contact_name || r.contact_phone || "-",
        r.assignee_name || "未指派",
        formatTicketSla(r, nowMs).label,
        fmtTime(r.created_at),
      ]),
    );
  };

  return (
    <div className="ld-desk-pane" style={{ flex: 1, padding: isMobile ? 12 : 20, overflowY: "auto", background: "#f1f5f9" }}>
      <Space direction="vertical" size={14} style={{ width: "100%" }}>
        {/* 顶部 KPI 概览条 */}
        <Row gutter={[10, 10]}>
          <Col xs={12} md={6}>
            <div className={`ld-kpi-card${scope === "open" ? " active" : ""}`} onClick={() => setScope((s) => (s === "open" ? "all" : "open"))}>
              <Text type="secondary" style={{ fontSize: 12 }}>待处理工单</Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: "#d97706", marginTop: 2 }}>{kpi.open}</div>
            </div>
          </Col>
          <Col xs={12} md={6}>
            <div className="ld-kpi-card" onClick={() => setScope("all")}>
              <Text type="secondary" style={{ fontSize: 12 }}>处理中工单</Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: "#4f46e5", marginTop: 2 }}>{kpi.prog}</div>
            </div>
          </Col>
          <Col xs={12} md={6}>
            <div className={`ld-kpi-card${scope === "overdue" ? " active" : ""}`} onClick={() => setScope((s) => (s === "overdue" ? "all" : "overdue"))}>
              <Text type="secondary" style={{ fontSize: 12 }}>SLA 已超时</Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: kpi.overdue > 0 ? "#dc2626" : "#0f172a", marginTop: 2 }}>{kpi.overdue}</div>
            </div>
          </Col>
          <Col xs={12} md={6}>
            <div className="ld-kpi-card" onClick={() => setScope("all")}>
              <Text type="secondary" style={{ fontSize: 12 }}>已解决 / 关闭</Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: "#059669", marginTop: 2 }}>{kpi.done}</div>
            </div>
          </Col>
        </Row>

        <Card style={{ borderRadius: 14, borderColor: "#e2e8f0" }} styles={{ body: { padding: isMobile ? 12 : 18 } }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
            <div>
              <Text strong style={{ fontSize: 16, color: "#0f172a" }}>跨项目服务工单中心</Text>
              <div style={{ fontSize: 12.5, color: "#64748b", marginTop: 2 }}>SLA 时效追踪、批量流转与跨项目客户售后协作</div>
            </div>
            <Space wrap style={isMobile ? { width: "100%" } : undefined}>
              <Button icon={<DownloadOutlined />} onClick={exportCsv}>
                导出 CSV
              </Button>
              <Button icon={<ReloadOutlined />} onClick={list.reload} loading={list.loading} />
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
                新建工单
              </Button>
            </Space>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
            <Segmented
              value={scope}
              onChange={(v) => setScope(v as any)}
              options={[
                { value: "all", label: "全部" },
                { value: "mine", label: "指派给我" },
                { value: "open", label: "待处理" },
                { value: "overdue", label: "已超时" },
              ]}
            />
            {isMobile ? (
              <Row gutter={[8, 8]} style={{ width: "100%" }}>
                <Col span={12}>
                  <Select
                    style={{ width: "100%" }}
                    value={projectId}
                    onChange={setProjectId}
                    options={[{ value: "", label: "全部项目" }, ...projects.map((p: any) => ({ value: p.id, label: p.name }))]}
                  />
                </Col>
                <Col span={12}>
                  <Select
                    style={{ width: "100%" }}
                    value={priorityFilter}
                    onChange={setPriorityFilter}
                    options={[
                      { value: "", label: "全部优先级" },
                      ...Object.entries(PRIO_META).map(([k, v]) => ({ value: k, label: v.label })),
                    ]}
                  />
                </Col>
                <Col span={12}>
                  <Select
                    style={{ width: "100%" }}
                    value={assigneeFilter}
                    onChange={setAssigneeFilter}
                    options={[{ value: "", label: "全部处理人" }, { value: "unassigned", label: "未指派" }, ...memberOpts]}
                  />
                </Col>
                <Col span={12}>
                  <Input.Search
                    allowClear
                    placeholder="搜索单号/标题"
                    style={{ width: "100%" }}
                    onSearch={setKw}
                    onChange={(e) => !e.target.value && setKw("")}
                  />
                </Col>
              </Row>
            ) : (
              <Space wrap size={8}>
                <Select
                  style={{ width: 132 }}
                  value={projectId}
                  onChange={setProjectId}
                  options={[{ value: "", label: "全部项目" }, ...projects.map((p: any) => ({ value: p.id, label: p.name }))]}
                />
                <Select
                  style={{ width: 112 }}
                  value={priorityFilter}
                  onChange={setPriorityFilter}
                  options={[
                    { value: "", label: "全部优先级" },
                    ...Object.entries(PRIO_META).map(([k, v]) => ({ value: k, label: v.label })),
                  ]}
                />
                <Select
                  style={{ width: 118 }}
                  value={assigneeFilter}
                  onChange={setAssigneeFilter}
                  options={[{ value: "", label: "全部处理人" }, { value: "unassigned", label: "未指派" }, ...memberOpts]}
                />
                <Input.Search
                  allowClear
                  placeholder="搜索单号/标题/客户"
                  style={{ width: 176 }}
                  onSearch={setKw}
                  onChange={(e) => !e.target.value && setKw("")}
                />
              </Space>
            )}
          </div>

          {selectedIds.length > 0 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 8,
                padding: "8px 12px",
                marginBottom: 12,
                background: "#eef2ff",
                border: "1px solid #c7d2fe",
                borderRadius: 10,
              }}
            >
              <Text strong style={{ color: "#3730a3", fontSize: 13 }}>
                已选择 {selectedIds.length} 张工单
              </Text>
              <Space wrap size={6}>
                <Select
                  size="small"
                  placeholder="批量指派给..."
                  style={{ width: 128 }}
                  disabled={batchBusy}
                  value={undefined}
                  onChange={(v) => runBatch({ assigneeId: v })}
                  options={memberOpts}
                />
                <Button size="small" loading={batchBusy} onClick={() => runBatch({ status: "in_progress" })}>
                  置为处理中
                </Button>
                <Button size="small" loading={batchBusy} onClick={() => runBatch({ status: "resolved" })}>
                  批量解决
                </Button>
                <Button size="small" loading={batchBusy} onClick={() => runBatch({ status: "closed" })}>
                  批量关闭
                </Button>
                <Button size="small" type="text" onClick={() => setSelectedIds([])}>
                  取消选择
                </Button>
              </Space>
            </div>
          )}

          {isMobile ? (
            !list.loading && !rows.length ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前条件下暂无服务工单">
                <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
                  新建首张工单
                </Button>
              </Empty>
            ) : (
              <div className="ld-m-list">
                {rows.map((r: any) => {
                  const sla = formatTicketSla(r, nowMs);
                  return (
                    <div key={r.id} className="ld-m-card" onClick={() => setActive(r)} style={{ cursor: "pointer" }}>
                      <div className="ld-m-card-head">
                        <Space wrap size={4}>
                          <Text code style={{ fontSize: 11.5 }}>{r.ticket_no}</Text>
                          <Tag color={PRIO_META[r.priority]?.color} style={{ marginInlineEnd: 0 }}>
                            {PRIO_META[r.priority]?.label ?? r.priority}
                          </Tag>
                          <Tag color={TICKET_STATUS[r.status]?.color} style={{ marginInlineEnd: 0 }}>
                            {TICKET_STATUS[r.status]?.label ?? r.status}
                          </Tag>
                        </Space>
                        <Tag color={sla.color} icon={sla.overdue ? <ExclamationCircleOutlined /> : <ClockCircleOutlined />} style={{ marginInlineEnd: 0, flexShrink: 0 }}>
                          {sla.label}
                        </Tag>
                      </div>
                      <Text strong style={{ fontSize: 14, lineHeight: 1.45, color: "#09090b" }}>{r.title}</Text>
                      <div className="ld-m-card-meta">
                        {r.project_name && <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>{r.project_name}</Tag>}
                        <span>客户：{r.contact_name || r.contact_phone || "未关联"}</span>
                        <span>· {r.assignee_name || "未指派"}</span>
                        <span style={{ marginLeft: "auto" }}>{fmtTime(r.created_at)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <Table
              rowKey="id"
              loading={list.loading}
              dataSource={rows}
              scroll={{ x: 820 }}
              rowSelection={{
                selectedRowKeys: selectedIds,
                onChange: (keys) => setSelectedIds(keys.map(String)),
              }}
              locale={{
                emptyText: (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前条件下暂无服务工单">
                    <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
                      新建首张工单
                    </Button>
                  </Empty>
                ),
              }}
              onRow={(r) => ({ onClick: () => setActive(r), style: { cursor: "pointer" } })}
              columns={[
                {
                  title: "工单信息",
                  width: 240,
                  render: (_, r: any) => (
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <Text code style={{ fontSize: 11.5 }}>{r.ticket_no}</Text>
                        <Text strong style={{ fontSize: 13.5 }}>{r.title}</Text>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, fontSize: 12, color: "#64748b", flexWrap: "wrap" }}>
                        {r.project_name && <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>{r.project_name}</Tag>}
                        <span>客户：{r.contact_name || r.contact_phone || "未关联"}</span>
                      </div>
                    </div>
                  ),
                },
                {
                  title: "优先级 / 状态",
                  width: 146,
                  render: (_, r: any) => (
                    <Space size={4} wrap>
                      <Tag color={PRIO_META[r.priority]?.color} style={{ marginInlineEnd: 0 }}>{PRIO_META[r.priority]?.label ?? r.priority}</Tag>
                      <Tag color={TICKET_STATUS[r.status]?.color} style={{ marginInlineEnd: 0 }}>{TICKET_STATUS[r.status]?.label ?? r.status}</Tag>
                    </Space>
                  ),
                },
                {
                  title: "SLA 时效",
                  width: 116,
                  render: (_, r: any) => {
                    const sla = formatTicketSla(r, nowMs);
                    return (
                      <Tag color={sla.color} icon={sla.overdue ? <ExclamationCircleOutlined /> : <ClockCircleOutlined />} style={{ marginInlineEnd: 0 }}>
                        {sla.label}
                      </Tag>
                    );
                  },
                },
                {
                  title: "处理人",
                  width: 122,
                  render: (_, r: any) =>
                    r.assignee_name ? (
                      <Space size={6}>
                        <Avatar size={22} src={r.assignee_avatar || undefined} style={{ background: "#4f46e5", fontSize: 11 }}>
                          {r.assignee_name.slice(0, 1)}
                        </Avatar>
                        <span style={{ fontSize: 12.5 }}>{r.assignee_name}</span>
                      </Space>
                    ) : (
                      <Text type="secondary" style={{ fontSize: 12 }}>未指派</Text>
                    ),
                },
                { title: "创建时间", dataIndex: "created_at", width: 108, render: (v) => <Text type="secondary" style={{ fontSize: 12 }}>{fmtTime(v)}</Text> },
              ]}
            />
          )}
        </Card>
      </Space>

      <Modal open={createOpen} onCancel={() => setCreateOpen(false)} footer={null} title="新建服务工单" width={500} destroyOnHidden>
        <Form
          form={form}
          layout="vertical"
          initialValues={{ projectId: projects[0]?.id, priority: "normal" }}
          onFinish={async (values) => {
            const { projectId: pid, ...rest } = values;
            const res = await run(() => post(`/projects/${pid}/tickets`, rest), "工单已创建");
            if (res) {
              setCreateOpen(false);
              form.resetFields();
              list.reload();
            }
          }}
        >
          <Form.Item name="projectId" label="所属项目" rules={[{ required: true }]}>
            <Select options={projects.map((p: any) => ({ value: p.id, label: p.name }))} />
          </Form.Item>
          <Form.Item name="title" label="工单标题" rules={[{ required: true, message: "请输入标题" }]}>
            <Input />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="priority" label="优先级（自动计算 SLA）">
                <Select
                  options={[
                    { value: "urgent", label: "紧急（2小时 SLA）" },
                    { value: "high", label: "高（8小时 SLA）" },
                    { value: "normal", label: "普通（24小时 SLA）" },
                    { value: "low", label: "低（72小时 SLA）" },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="assigneeId" label="指派坐席">
                <Select allowClear options={memberOpts} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="description" label="详细描述">
            <Input.TextArea rows={4} />
          </Form.Item>
          <div style={{ textAlign: "right" }}>
            <Button type="primary" htmlType="submit">
              创建工单
            </Button>
          </div>
        </Form>
      </Modal>

      <Drawer open={!!active} onClose={() => setActive(null)} width={isMobile ? "100%" : 520} title={active ? `${active.ticket_no} · 工单详情` : ""}>
        {active && (
          <Space direction="vertical" size={16} style={{ width: "100%" }}>
            <div>
              <Typography.Title level={4} style={{ margin: "0 0 8px" }}>
                {active.title}
              </Typography.Title>
              <Space wrap size={6}>
                {(() => {
                  const sla = formatTicketSla(active, nowMs);
                  return (
                    <Tag color={sla.color} icon={sla.overdue ? <ExclamationCircleOutlined /> : <ClockCircleOutlined />}>
                      SLA：{sla.label}
                    </Tag>
                  );
                })()}
                {active.due_at && (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    截止：{fmtTime(active.due_at)}
                  </Text>
                )}
              </Space>
            </div>
            <Paragraph style={{ background: "#f8fafc", padding: 12, borderRadius: 8, whiteSpace: "pre-wrap", margin: 0 }}>
              {active.description || "暂无描述"}
            </Paragraph>
            <Space wrap>
              <Select
                size="small"
                value={active.status}
                onChange={(v) => updateTicket(active.id, { status: v })}
                options={Object.entries(TICKET_STATUS).map(([k, v]) => ({ value: k, label: v.label }))}
              />
              <Select
                size="small"
                value={active.priority}
                onChange={(v) => updateTicket(active.id, { priority: v })}
                options={Object.entries(PRIO_META).map(([k, v]) => ({ value: k, label: v.label }))}
              />
              <Select
                size="small"
                allowClear
                placeholder="指派同事"
                style={{ width: 130 }}
                value={active.assignee_id || undefined}
                onChange={(v) => updateTicket(active.id, { assigneeId: v ?? null })}
                options={memberOpts}
              />
              {active.conversation_id && (
                <Button size="small" icon={<MessageOutlined />} onClick={() => (setActive(null), onOpenConv(active.conversation_id))}>
                  打开会话接待
                </Button>
              )}
            </Space>

            <Card size="small" title={<Space><CommentOutlined /><span>跟进时间线</span></Space>}>
              <List
                size="small"
                locale={{ emptyText: "暂无跟进记录" }}
                dataSource={Array.isArray(active.comments) ? active.comments : []}
                renderItem={(cm: any) => (
                  <List.Item style={{ paddingInline: 0 }}>
                    <div style={{ width: "100%" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#64748b" }}>
                        <Text strong>{cm.author}</Text>
                        <span>{fmtTime(cm.at)}</span>
                      </div>
                      <div style={{ fontSize: 13, marginTop: 4 }}>{cm.text}</div>
                    </div>
                  </List.Item>
                )}
              />
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                <Input
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="添加内部跟进记录..."
                />
                <Button
                  type="primary"
                  onClick={async () => {
                    if (!commentText.trim()) return;
                    const updated = await run(() => post(`/tickets/${active.id}/comments`, { text: commentText.trim() }), "已记录");
                    if (updated) {
                      setCommentText("");
                      setActive((cur: any) => (cur ? { ...cur, comments: updated.comments } : null));
                      list.reload();
                    }
                  }}
                >
                  提交
                </Button>
              </div>
            </Card>
          </Space>
        )}
      </Drawer>
    </div>
  );
}

/* ---------- 跨项目客户名录视图 ---------- */

function DeskContactsView({ teamId, isMobile, onOpenConv }: { teamId: string; isMobile: boolean; onOpenConv: (convId: string) => void }) {
  const [status, setStatus] = useState("");
  const [kw, setKw] = useState("");
  const [editing, setEditing] = useState<any>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form] = Form.useForm();
  const [createForm] = Form.useForm();
  const list = useLoad(() => {
    const ps = new URLSearchParams();
    if (status) ps.set("status", status);
    if (kw.trim()) ps.set("q", kw.trim());
    return get<any[]>(`/teams/${teamId}/desk/contacts?${ps.toString()}`);
  }, [teamId, status, kw]);

  const rows = list.data ?? [];
  const kpi = useMemo(() => {
    let leadNew = 0;
    let following = 0;
    let converted = 0;
    for (const r of rows) {
      const st = r.attributes?.status || "new";
      if (st === "new") leadNew += 1;
      else if (st === "following") following += 1;
      else if (st === "converted") converted += 1;
    }
    return { total: rows.length, leadNew, following, converted };
  }, [rows]);

  const exportCsv = () => {
    if (!rows.length) return toast.err("当前暂无客户档案可导出");
    downloadCsv(
      `contacts-${new Date().toISOString().slice(0, 10)}.csv`,
      ["客户姓名", "公司", "手机/微信", "邮箱", "跟进状态", "会话次数", "最近活跃"],
      rows.map((r) => [
        r.name || "未命名",
        r.attributes?.company || "-",
        r.phone || "-",
        r.email || "-",
        LEAD_STATUS[r.attributes?.status || "new"]?.label ?? "待跟进",
        r.conversation_count ?? 0,
        fmtTime(r.last_active_at),
      ]),
    );
  };

  return (
    <div className="ld-desk-pane" style={{ flex: 1, padding: isMobile ? 12 : 20, overflowY: "auto", background: "#f1f5f9" }}>
      <Space direction="vertical" size={14} style={{ width: "100%" }}>
        <Row gutter={[10, 10]}>
          <Col xs={12} md={6}>
            <div className={`ld-kpi-card${status === "" ? " active" : ""}`} onClick={() => setStatus("")}>
              <Text type="secondary" style={{ fontSize: 12 }}>当前客户档案</Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: "#0f172a", marginTop: 2 }}>{kpi.total}</div>
            </div>
          </Col>
          <Col xs={12} md={6}>
            <div className={`ld-kpi-card${status === "new" ? " active" : ""}`} onClick={() => setStatus((s) => (s === "new" ? "" : "new"))}>
              <Text type="secondary" style={{ fontSize: 12 }}>待跟进线索</Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: "#d97706", marginTop: 2 }}>{kpi.leadNew}</div>
            </div>
          </Col>
          <Col xs={12} md={6}>
            <div className={`ld-kpi-card${status === "following" ? " active" : ""}`} onClick={() => setStatus((s) => (s === "following" ? "" : "following"))}>
              <Text type="secondary" style={{ fontSize: 12 }}>跟进中客户</Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: "#4f46e5", marginTop: 2 }}>{kpi.following}</div>
            </div>
          </Col>
          <Col xs={12} md={6}>
            <div className={`ld-kpi-card${status === "converted" ? " active" : ""}`} onClick={() => setStatus((s) => (s === "converted" ? "" : "converted"))}>
              <Text type="secondary" style={{ fontSize: 12 }}>已转化成交</Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: "#059669", marginTop: 2 }}>{kpi.converted}</div>
            </div>
          </Col>
        </Row>

        <Card style={{ borderRadius: 14, borderColor: "#e2e8f0" }} styles={{ body: { padding: isMobile ? 12 : 18 } }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
            <div>
              <Text strong style={{ fontSize: 16, color: "#0f172a" }}>团队客户名录</Text>
              <div style={{ fontSize: 12.5, color: "#64748b", marginTop: 2 }}>汇集对话自动留资、身份验签同步及工作台录入的全部客户档案</div>
            </div>
            <Space wrap style={isMobile ? { width: "100%" } : undefined}>
              <Button icon={<DownloadOutlined />} onClick={exportCsv}>
                导出 CSV
              </Button>
              <Button icon={<ReloadOutlined />} onClick={list.reload} loading={list.loading} />
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
                新建客户
              </Button>
            </Space>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
            <Segmented
              value={status}
              onChange={(v) => setStatus(String(v))}
              options={[
                { value: "", label: "全部" },
                { value: "new", label: "待跟进" },
                { value: "following", label: "跟进中" },
                { value: "converted", label: "已转化" },
                { value: "closed", label: "已关闭" },
              ]}
            />
            <Input.Search
              allowClear
              placeholder="搜索姓名/手机/公司"
              style={{ width: isMobile ? "100%" : 210 }}
              onSearch={setKw}
              onChange={(e) => !e.target.value && setKw("")}
            />
          </div>

          {isMobile ? (
            !list.loading && !rows.length ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无客户线索档案">
                <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
                  新建客户档案
                </Button>
              </Empty>
            ) : (
              <div className="ld-m-list">
                {rows.map((r: any) => {
                  const st = LEAD_STATUS[r.attributes?.status || "new"] ?? LEAD_STATUS.new;
                  const openEditDrawer = () => {
                    setEditing(r);
                    form.setFieldsValue({
                      name: r.name ?? "",
                      phone: r.phone ?? "",
                      email: r.email ?? "",
                      company: r.attributes?.company ?? "",
                      status: r.attributes?.status ?? "new",
                      note: r.attributes?.note ?? r.attributes?.message ?? "",
                    });
                  };
                  return (
                    <div key={r.id} className="ld-m-card">
                      <div className="ld-m-card-head">
                        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
                          <Avatar size={36} style={{ background: "#4f46e5", flexShrink: 0 }}>
                            {(r.name || "客").slice(0, 1)}
                          </Avatar>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <Text strong ellipsis style={{ display: "block", fontSize: 14.5, color: "#09090b" }}>
                              {r.name || "未命名"}
                            </Text>
                            <Text type="secondary" ellipsis style={{ display: "block", fontSize: 12 }}>
                              {r.attributes?.company || r.attributes?.source || "访客客户"}
                            </Text>
                          </div>
                        </div>
                        <Tag color={st.color} style={{ marginInlineEnd: 0, flexShrink: 0 }}>
                          {st.label}
                        </Tag>
                      </div>

                      <div className="ld-m-card-meta">
                        <span>{r.phone ? <Text copyable>{r.phone}</Text> : "无手机/微信"}</span>
                        {r.email && <Text copyable type="secondary">{r.email}</Text>}
                        <Tag color="indigo" style={{ marginInlineEnd: 0 }}>
                          {r.conversation_count ?? 0} 次会话
                        </Tag>
                        <span style={{ marginLeft: "auto" }}>{fmtTime(r.last_active_at)}</span>
                      </div>

                      <div className="ld-m-card-actions">
                        {r.latest_conversation_id && (
                          <Button size="small" icon={<MessageOutlined />} onClick={() => onOpenConv(r.latest_conversation_id)} style={{ flex: 1 }}>
                            打开会话
                          </Button>
                        )}
                        <Button size="small" type="primary" ghost onClick={openEditDrawer} style={{ flex: 1 }}>
                          跟进编辑
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <Table
              rowKey="id"
              loading={list.loading}
              dataSource={rows}
              scroll={{ x: 840 }}
              locale={{
                emptyText: (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无客户线索档案">
                    <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
                      新建客户档案
                    </Button>
                  </Empty>
                ),
              }}
              columns={[
                {
                  title: "客户信息",
                  width: 220,
                  render: (_, r: any) => (
                    <Space size={10}>
                      <Avatar size={32} style={{ background: "#4f46e5", flexShrink: 0 }}>
                        {(r.name || "客").slice(0, 1)}
                      </Avatar>
                      <div style={{ minWidth: 0 }}>
                        <Text strong>{r.name || "未命名"}</Text>
                        <div style={{ fontSize: 12, color: "#64748b" }}>{r.attributes?.company || r.attributes?.source || "访客客户"}</div>
                      </div>
                    </Space>
                  ),
                },
                {
                  title: "联系方式",
                  width: 210,
                  render: (_, r: any) => (
                    <div style={{ fontSize: 12.5 }}>
                      <div>{r.phone ? <Text copyable>{r.phone}</Text> : <Text type="secondary">无手机/微信</Text>}</div>
                      {r.email && <div style={{ color: "#64748b" }}><Text copyable type="secondary">{r.email}</Text></div>}
                    </div>
                  ),
                },
                {
                  title: "跟进状态",
                  width: 96,
                  render: (_, r: any) => {
                    const st = LEAD_STATUS[r.attributes?.status || "new"] ?? LEAD_STATUS.new;
                    return <Tag color={st.color}>{st.label}</Tag>;
                  },
                },
                {
                  title: "互动概况",
                  width: 146,
                  render: (_, r: any) => (
                    <div style={{ fontSize: 12 }}>
                      <Tag color="indigo" style={{ marginInlineEnd: 0, marginBottom: 2 }}>{r.conversation_count ?? 0} 次会话</Tag>
                      <div style={{ color: "#64748b" }}>{fmtTime(r.last_active_at)}</div>
                    </div>
                  ),
                },
                {
                  title: "操作",
                  width: 132,
                  align: "right",
                  render: (_, r: any) => (
                    <Space size={4}>
                      {r.latest_conversation_id && (
                        <Button size="small" type="link" onClick={() => onOpenConv(r.latest_conversation_id)}>
                          打开会话
                        </Button>
                      )}
                      <Button
                        size="small"
                        type="link"
                        onClick={() => {
                          setEditing(r);
                          form.setFieldsValue({
                            name: r.name ?? "",
                            phone: r.phone ?? "",
                            email: r.email ?? "",
                            company: r.attributes?.company ?? "",
                            status: r.attributes?.status ?? "new",
                            note: r.attributes?.note ?? r.attributes?.message ?? "",
                          });
                        }}
                      >
                        跟进
                      </Button>
                    </Space>
                  ),
                },
              ]}
            />
          )}
        </Card>
      </Space>

      <Modal open={createOpen} onCancel={() => setCreateOpen(false)} footer={null} title="新建客户档案" width={460} destroyOnHidden>
        <Form
          form={createForm}
          layout="vertical"
          initialValues={{ status: "new" }}
          onFinish={async (values) => {
            const res = await run(() => post(`/teams/${teamId}/desk/contacts`, values), "客户档案已创建");
            if (res) {
              setCreateOpen(false);
              createForm.resetFields();
              list.reload();
            }
          }}
        >
          <Form.Item name="name" label="客户姓名" rules={[{ required: true, message: "请输入客户姓名" }]}>
            <Input />
          </Form.Item>
          <Form.Item name="company" label="企业 / 组织">
            <Input />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="phone" label="手机 / 微信">
                <Input />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="email" label="邮箱">
                <Input />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="status" label="跟进状态">
            <Select options={Object.entries(LEAD_STATUS).map(([k, v]) => ({ value: k, label: v.label }))} />
          </Form.Item>
          <Form.Item name="note" label="客户备注">
            <Input.TextArea rows={3} />
          </Form.Item>
          <div style={{ textAlign: "right" }}>
            <Button type="primary" htmlType="submit">
              创建档案
            </Button>
          </div>
        </Form>
      </Modal>

      <Drawer open={!!editing} onClose={() => setEditing(null)} width={isMobile ? "100%" : 440} title="客户档案与跟进">
        <Form
          form={form}
          layout="vertical"
          onFinish={async (values) => {
            const ok = await run(() => patch(`/contacts/${editing.id}`, values), "客户档案已保存");
            if (ok) {
              setEditing(null);
              list.reload();
            }
          }}
        >
          <Form.Item name="name" label="客户姓名" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="company" label="企业 / 组织">
            <Input />
          </Form.Item>
          <Form.Item name="phone" label="手机 / 微信">
            <Input />
          </Form.Item>
          <Form.Item name="email" label="邮箱">
            <Input />
          </Form.Item>
          <Form.Item name="status" label="跟进状态">
            <Select options={Object.entries(LEAD_STATUS).map(([k, v]) => ({ value: k, label: v.label }))} />
          </Form.Item>
          <Form.Item name="note" label="跟进备注">
            <Input.TextArea rows={4} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            保存档案
          </Button>
        </Form>
      </Drawer>
    </div>
  );
}

/* ---------- 接待统计与在线坐席看板 ---------- */

function DeskStatsView({ teamId, isMobile }: { teamId: string; isMobile: boolean }) {
  const stats = useLoad(() => get<any>(`/teams/${teamId}/desk/stats`), [teamId]);
  const s = stats.data?.summary ?? {};
  const board: any[] = stats.data?.leaderboard ?? [];

  return (
    <div className="ld-desk-pane" style={{ flex: 1, padding: isMobile ? 12 : 20, overflowY: "auto", background: "#f8fafc" }}>
      <Space direction="vertical" size={isMobile ? 12 : 18} style={{ width: "100%" }}>
        <Row gutter={isMobile ? [10, 10] : [16, 16]}>
          <Col xs={12} md={6}>
            <Card>
              <Statistic title="今日会话总数" value={s.today_conversations ?? 0} prefix={<MessageOutlined style={{ color: "#4f46e5" }} />} suffix={s.today_closed ? <Text type="secondary" style={{ fontSize: 12 }}>(已结束 {s.today_closed})</Text> : undefined} />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card>
              <Statistic
                title="待接入 / 超时工单"
                value={s.pending_human ?? 0}
                valueStyle={{ color: (s.pending_human ?? 0) > 0 ? "#d97706" : undefined }}
                suffix={<Text type="secondary" style={{ fontSize: 12 }}>/ 超时工单 {s.overdue_tickets ?? 0}</Text>}
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card>
              <Statistic title="在线 / 忙碌坐席" value={s.online_agents ?? 0} prefix={<TeamOutlined style={{ color: "#10b981" }} />} />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card>
              <Statistic
                title="整体满意度 (CSAT)"
                value={s.csat_rate != null ? `${s.csat_rate}%` : "-"}
                prefix={<CheckCircleOutlined style={{ color: "#10b981" }} />}
                suffix={s.csat_avg_score != null ? <Text type="secondary" style={{ fontSize: 12 }}>({s.csat_avg_score}★)</Text> : undefined}
              />
            </Card>
          </Col>
        </Row>

        <Card title="团队坐席在线状态与近 7 天接待绩效" extra={<Button size="small" icon={<ReloadOutlined />} onClick={stats.reload}>刷新</Button>}>
          {isMobile ? (
            <div className="ld-m-list">
              {board.map((r: any) => {
                const meta = PRESENCE_META[r.presence as PresenceStatus] ?? PRESENCE_META.offline;
                return (
                  <div key={r.id} className="ld-m-card">
                    <div className="ld-m-card-head">
                      <Space size={10}>
                        <Avatar size={34} src={r.avatar || undefined} style={{ background: "#4f46e5", flexShrink: 0 }}>
                          {(r.nickname || "客").slice(0, 1)}
                        </Avatar>
                        <div>
                          <Space size={6}>
                            <Text strong>{r.nickname || "客服坐席"}</Text>
                            <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>{ROLE_LABELS[r.role as Role] ?? r.role}</Tag>
                          </Space>
                          {r.title && <div style={{ fontSize: 12, color: "#64748b" }}>{r.title}</div>}
                        </div>
                      </Space>
                      <Space size={5} style={{ flexShrink: 0 }}>
                        <span style={{ width: 8, height: 8, borderRadius: "50%", background: meta.color, display: "inline-block" }} />
                        <Text style={{ fontSize: 12 }}>{meta.label}</Text>
                      </Space>
                    </div>
                    <div className="ld-m-metric-grid">
                      <div className="ld-m-metric">
                        <div style={{ fontSize: 11, color: "#71717a" }}>当前接待</div>
                        <div style={{ fontSize: 16, fontWeight: 700, color: "#2563eb", marginTop: 2 }}>{r.active_conversations ?? 0}</div>
                      </div>
                      <div className="ld-m-metric">
                        <div style={{ fontSize: 11, color: "#71717a" }}>7天回复</div>
                        <div style={{ fontSize: 16, fontWeight: 700, color: "#09090b", marginTop: 2 }}>{r.replies_7d ?? 0}</div>
                      </div>
                      <div className="ld-m-metric">
                        <div style={{ fontSize: 11, color: "#71717a" }}>7天负责</div>
                        <div style={{ fontSize: 16, fontWeight: 700, color: "#09090b", marginTop: 2 }}>{r.handled_7d ?? 0}</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <Table
              rowKey="id"
              loading={stats.loading}
              dataSource={board}
              scroll={{ x: 760 }}
              pagination={false}
              columns={[
                {
                  title: "坐席客服",
                  width: 210,
                  render: (_, r: any) => (
                    <Space size={10}>
                      <Avatar size={32} src={r.avatar || undefined} style={{ background: "#4f46e5" }}>
                        {(r.nickname || "客").slice(0, 1)}
                      </Avatar>
                      <div>
                        <Space size={6}>
                          <Text strong>{r.nickname || "客服坐席"}</Text>
                          <Tag>{ROLE_LABELS[r.role as Role] ?? r.role}</Tag>
                        </Space>
                        {r.title && <div style={{ fontSize: 12, color: "#64748b" }}>{r.title}</div>}
                      </div>
                    </Space>
                  ),
                },
                {
                  title: "实时在线状态",
                  dataIndex: "presence",
                  render: (v: PresenceStatus) => {
                    const meta = PRESENCE_META[v] ?? PRESENCE_META.offline;
                    return (
                      <Space size={6}>
                        <span style={{ width: 8, height: 8, borderRadius: "50%", background: meta.color, display: "inline-block" }} />
                        <span>{meta.label}</span>
                      </Space>
                    );
                  },
                },
                { title: "当前人工接待中", dataIndex: "active_conversations", render: (v) => <Tag color="processing">{v}</Tag> },
                { title: "近 7 天人工回复消息数", dataIndex: "replies_7d" },
                { title: "近 7 天负责会话数", dataIndex: "handled_7d" },
              ]}
            />
          )}
        </Card>
      </Space>
    </div>
  );
}
