import { getCmsDashboardStats, useQuery } from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { Button } from "../../client/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../client/components/ui/card";
import { CmsLayout } from "../components/layout/CmsLayout";
import { useCmsAuthor } from "../hooks/useCmsAuthor";

const STAT_LABELS: { key: keyof StatCounts; label: string }[] = [
  { key: "totalPosts", label: "总文章数" },
  { key: "draftCount", label: "草稿" },
  { key: "pendingReviewCount", label: "待审核" },
  { key: "publishedCount", label: "已发布" },
  { key: "archivedCount", label: "归档" },
  { key: "recycleCount", label: "回收站" },
];

type StatCounts = {
  totalPosts: number;
  draftCount: number;
  pendingReviewCount: number;
  publishedCount: number;
  archivedCount: number;
  recycleCount: number;
};

export function DashboardPage() {
  const author = useCmsAuthor();
  const { data: stats, isLoading } = useQuery(getCmsDashboardStats);

  const maxTrendCount = Math.max(1, ...(stats?.last7DaysPublishTrend.map((d) => d.count) ?? [0]));

  return (
    <CmsLayout>
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">工作台</h1>

        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
          {STAT_LABELS.map(({ key, label }) => (
            <Card key={key}>
              <CardHeader className="pb-2">
                <CardTitle className="text-muted-foreground text-sm font-medium">
                  {label}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  {isLoading ? "…" : (stats?.[key] ?? 0)}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">近 7 天发布趋势</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex h-32 items-end gap-2">
              {stats?.last7DaysPublishTrend.map((d) => (
                <div key={d.date} className="flex flex-1 flex-col items-center gap-1">
                  <div
                    className="bg-primary w-full rounded-t"
                    style={{ height: `${(d.count / maxTrendCount) * 100}%`, minHeight: 2 }}
                    title={`${d.date}: ${d.count} 篇`}
                  />
                  <span className="text-muted-foreground text-[10px]">{d.date.slice(5)}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-wrap gap-3">
          <Button asChild>
            <Link to={routes.CmsPostEditRoute.build({ params: { postId: "new" } })}>
              新建文章
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link to={routes.CmsPostListRoute.build({ search: { status: "pending_review" } })}>
              待审核列表
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link to={routes.CmsTagRoute.to}>标签管理</Link>
          </Button>
          {author?.role === "admin" && (
            <Button asChild variant="outline">
              <Link to={routes.CmsRecycleRoute.to}>回收站</Link>
            </Button>
          )}
        </div>
      </div>
    </CmsLayout>
  );
}
