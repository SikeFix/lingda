import { type ReactNode, useEffect, useState } from "react";
import { useParams } from "react-router";
import { PageContainer } from "@ant-design/pro-components";
import { DownloadOutlined, ReloadOutlined } from "@ant-design/icons";
import { Button, Card, DatePicker, Input, Select, Space, Table, Tag, Typography } from "antd";
import { can } from "@lingda/shared";
import { get } from "../api";
import { useTeamRole } from "./team";
import { ErrorBox, fmtTime } from "../ui";

const { Text } = Typography;

/** 动作代码 → 中文说明与颜色 */
const ACTION_LABELS: Record<string, { label: string; color?: string }> = {
  "project.create": { label: "创建项目", color: "blue" },
  "project.quickstart": { label: "极速向导建项目", color: "blue" },
  "project.delete": { label: "删除项目", color: "red" },
  "project.reports": { label: "修改运营报告推送" },
  "project.privacy": { label: "修改隐私脱敏", color: "purple" },
  "agent.publish": { label: "发布客服版本", color: "green" },
  "agent.rollback": { label: "回滚客服版本", color: "orange" },
  "agent.restore_draft": { label: "恢复历史版本到草稿" },
  "member.role": { label: "修改成员角色", color: "purple" },
  "member.remove": { label: "移除成员", color: "red" },
  "member.profile": { label: "修改成员客服形象" },
  "member.projects": { label: "修改成员可访问项目", color: "purple" },
  "knowledge_gap.resolve": { label: "知识盲区沉淀 FAQ", color: "green" },
  "audit.export": { label: "导出审计日志" },
};

const actionText = (a: string) => ACTION_LABELS[a]?.label ?? a;

type SearchResp = {
  items: any[];
  nextBefore: number | null;
  actions: { action: string; count: number }[];
  actors: { id: string; nickname: string }[];
};

export function AuditPage() {
  const { teamId } = useParams();
  const role = useTeamRole();
  const [filters, setFilters] = useState<{ action?: string; actor?: string; from?: string; to?: string; q?: string }>({});
  const [items, setItems] = useState<any[]>([]);
  const [facets, setFacets] = useState<Pick<SearchResp, "actions" | "actors">>({ actions: [], actors: [] });
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const qs = (extra: Record<string, string | number | undefined> = {}) => {
    const p = new URLSearchParams();
    Object.entries({ ...filters, ...extra }).forEach(([k, v]) => {
      if (v !== undefined && v !== "" && v !== null) p.set(k, String(v));
    });
    return p.toString();
  };

  const load = async (append = false) => {
    setLoading(true);
    setError(null);
    try {
      const r = await get<SearchResp>(`/teams/${teamId}/audit-logs/search?${qs(append && nextBefore ? { before: nextBefore } : {})}`);
      setItems((prev) => (append ? [...prev, ...r.items] : r.items));
      setNextBefore(r.nextBefore);
      setFacets({ actions: r.actions, actors: r.actors });
    } catch (e: any) {
      setError(e?.message ?? "加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (can(role, "member.manage")) void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId, role, filters]);

  if (!can(role, "member.manage")) return <ErrorBox error="只有所有者和管理员可以查看审计日志" />;

  return (
    <PageContainer
      title="审计日志"
      content="记录团队内的关键操作：成员与权限、客服发布与回滚、项目设置、知识沉淀等，可筛选并导出 CSV 留档。"
      extra={
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => load(false)}>
            刷新
          </Button>
          <Button icon={<DownloadOutlined />} href={`/api/v1/teams/${teamId}/audit-logs/export?${qs()}`}>
            导出 CSV
          </Button>
        </Space>
      }
    >
      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <Select
            allowClear
            placeholder="全部动作"
            style={{ width: 200 }}
            value={filters.action}
            onChange={(v) => setFilters({ ...filters, action: v })}
            options={facets.actions.map((a) => ({ value: a.action, label: `${actionText(a.action)}（${a.count}）` }))}
          />
          <Select
            allowClear
            placeholder="全部操作人"
            style={{ width: 160 }}
            value={filters.actor}
            onChange={(v) => setFilters({ ...filters, actor: v })}
            options={facets.actors.map((a) => ({ value: a.id, label: a.nickname || a.id.slice(0, 8) }))}
          />
          <DatePicker.RangePicker
            onChange={(v) =>
              setFilters({
                ...filters,
                from: v?.[0]?.format("YYYY-MM-DD"),
                to: v?.[1]?.format("YYYY-MM-DD"),
              })
            }
          />
          <Input.Search
            allowClear
            placeholder="搜索对象 ID 或详情"
            style={{ width: 220 }}
            onSearch={(v) => setFilters({ ...filters, q: v.trim() || undefined })}
          />
        </Space>
        {error && <ErrorBox error={error} />}
        <Table
          rowKey="id"
          size="small"
          loading={loading}
          dataSource={items}
          pagination={false}
          scroll={{ x: 760 }}
          columns={[
            { title: "时间", dataIndex: "created_at", width: 160, render: fmtTime },
            { title: "操作人", dataIndex: "nickname", width: 120, render: (v) => v ?? <Text type="secondary">系统</Text> },
            {
              title: "动作",
              dataIndex: "action",
              width: 190,
              render: (a: string) => (
                <Tooltipless>
                  <Tag color={ACTION_LABELS[a]?.color}>{actionText(a)}</Tag>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {a}
                  </Text>
                </Tooltipless>
              ),
            },
            {
              title: "对象",
              dataIndex: "target",
              width: 180,
              render: (v: string, r: any) =>
                r.target_name ? (
                  <Text>{r.target_name}</Text>
                ) : v ? (
                  <Text code style={{ fontSize: 11 }}>
                    {v.slice(0, 13)}
                  </Text>
                ) : (
                  "-"
                ),
            },
            {
              title: "详情",
              dataIndex: "detail",
              render: (d: any) => {
                const entries = Object.entries(d ?? {});
                if (!entries.length) return <Text type="secondary">-</Text>;
                return (
                  <Text style={{ fontSize: 12 }}>
                    {entries
                      .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
                      .join("；")
                      .slice(0, 240)}
                  </Text>
                );
              },
            },
          ]}
        />
        {nextBefore && (
          <div style={{ textAlign: "center", marginTop: 16 }}>
            <Button loading={loading} onClick={() => load(true)}>
              加载更多
            </Button>
          </div>
        )}
      </Card>
    </PageContainer>
  );
}

function Tooltipless({ children }: { children: ReactNode }) {
  return <Space size={4} wrap>{children}</Space>;
}
