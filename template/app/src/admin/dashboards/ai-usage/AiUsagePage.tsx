import { useEffect, useState } from "react";
import { type AuthUser } from "wasp/auth";
import { api } from "wasp/client/api";
import { Button } from "../../../client/components/ui/button";
import { Input } from "../../../client/components/ui/input";
import { Label } from "../../../client/components/ui/label";
import { toast } from "../../../client/hooks/use-toast";
import { Breadcrumb } from "../../layout/Breadcrumb";
import { DefaultLayout } from "../../layout/DefaultLayout";
import { LoadingSpinner } from "../../layout/LoadingSpinner";

type AiCallLogRow = {
  id: string;
  userId: string;
  requestId: string;
  action: string;
  cost: string | number;
  ip: string | null;
  createdAt: string;
  user?: { email: string | null; username: string | null };
};

type LogsResponse = { logs: AiCallLogRow[]; total: number };

const pageSize = 20;

export function AiUsagePage({ user }: { user: AuthUser }) {
  const [page, setPage] = useState(1);
  const [logs, setLogs] = useState<AiCallLogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [quotaUserId, setQuotaUserId] = useState("");
  const [quotaRemaining, setQuotaRemaining] = useState(10);
  const [isSavingQuota, setIsSavingQuota] = useState(false);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  async function loadLogs(nextPage = page) {
    setIsLoading(true);
    try {
      const payload = await api
        .get("/ai/call-logs", { searchParams: { page: nextPage, pageSize } })
        .json<LogsResponse>();
      setLogs(payload.logs);
      setTotal(payload.total);
    } catch (error) {
      toast({
        title: "Failed to load AI logs",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadLogs(page);
  }, [page]);

  const handleSaveQuota = async () => {
    if (!quotaUserId.trim()) return;
    setIsSavingQuota(true);
    try {
      await api
        .put(`/admin/ai/users/${quotaUserId.trim()}/quota`, {
          json: { remaining: quotaRemaining },
        })
        .json();
      toast({ title: "Quota updated" });
    } catch (error) {
      toast({
        title: "Failed to update quota",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setIsSavingQuota(false);
    }
  };

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="AI Usage" />
      <div className="flex flex-col gap-8">
        <div className="border-border bg-card rounded-sm border p-6 shadow-sm">
          <h3 className="mb-4 text-sm font-semibold">Set remaining daily quota</h3>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="quota-user-id">User ID</Label>
              <Input
                id="quota-user-id"
                value={quotaUserId}
                onChange={(event) => setQuotaUserId(event.currentTarget.value)}
                placeholder="user uuid"
                className="min-w-72"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="quota-remaining">Remaining</Label>
              <Input
                id="quota-remaining"
                type="number"
                min={0}
                value={quotaRemaining}
                onChange={(event) =>
                  setQuotaRemaining(Number(event.currentTarget.value))
                }
                className="w-28"
              />
            </div>
            <Button
              type="button"
              onClick={() => void handleSaveQuota()}
              disabled={isSavingQuota || !quotaUserId.trim()}
            >
              Save
            </Button>
          </div>
        </div>

        <div className="border-border bg-card rounded-sm border shadow-sm">
          <div className="flex items-center justify-between p-6">
            <h3 className="text-sm font-semibold">Call logs ({total})</h3>
            <div className="flex items-center gap-2 text-sm">
              <span>page</span>
              <Input
                type="number"
                min={1}
                max={totalPages}
                value={page}
                onChange={(event) => {
                  const value = Number(event.currentTarget.value);
                  if (value >= 1 && value <= totalPages) setPage(value);
                }}
                className="w-20"
              />
              <span>/ {totalPages}</span>
            </div>
          </div>
          <div className="border-border text-muted-foreground grid grid-cols-12 border-t px-6 py-3 text-xs font-medium">
            <div className="col-span-3">User</div>
            <div className="col-span-2">Action</div>
            <div className="col-span-3">Request ID</div>
            <div className="col-span-1">Cost</div>
            <div className="col-span-2">Time</div>
            <div className="col-span-1">IP</div>
          </div>
          {isLoading && <LoadingSpinner />}
          {!isLoading &&
            logs.map((log) => (
              <div
                key={log.id}
                className="grid grid-cols-12 gap-2 px-6 py-3 text-sm"
              >
                <div className="col-span-3 truncate">
                  <div>{log.user?.email ?? log.userId}</div>
                  <button
                    type="button"
                    className="text-muted-foreground text-xs underline"
                    onClick={() => setQuotaUserId(log.userId)}
                  >
                    {log.userId}
                  </button>
                </div>
                <div className="col-span-2">{log.action}</div>
                <div className="col-span-3 truncate font-mono text-xs">
                  {log.requestId}
                </div>
                <div className="col-span-1">{String(log.cost)}</div>
                <div className="col-span-2 text-xs">
                  {new Date(log.createdAt).toLocaleString()}
                </div>
                <div className="col-span-1 truncate text-xs">{log.ip ?? "-"}</div>
              </div>
            ))}
        </div>
      </div>
    </DefaultLayout>
  );
}
