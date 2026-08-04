import { useEffect, useState } from "react";
import { type AuthUser } from "wasp/auth";
import {
  getAiSpendGuardDashboard,
  updateAiSpendPolicy,
  useQuery,
} from "wasp/client/operations";
import { Breadcrumb } from "../admin/layout/Breadcrumb";
import { DefaultLayout } from "../admin/layout/DefaultLayout";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Input } from "../client/components/ui/input";
import { Label } from "../client/components/ui/label";
import { Switch } from "../client/components/ui/switch";
import { Textarea } from "../client/components/ui/textarea";
import { toast } from "../client/hooks/use-toast";

type Policy = {
  scope: "PLATFORM" | "OPERATION";
  scopeKey: string;
  enabled: boolean;
  dailyBudgetMicroUsd: string;
  budgetMicroUsd: string;
  spentMicroUsd: string;
  reservedMicroUsd: string;
  remainingMicroUsd: string;
};

function formatMicroUsd(value: string): string {
  const usd = Number(value) / 1_000_000;
  return Number.isFinite(usd)
    ? usd.toLocaleString(undefined, {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: 2,
        maximumFractionDigits: 6,
      })
    : value;
}

function PolicyCard({
  policy,
  onSaved,
}: {
  policy: Policy;
  onSaved: () => Promise<unknown>;
}) {
  const [enabled, setEnabled] = useState(policy.enabled);
  const [budget, setBudget] = useState(policy.dailyBudgetMicroUsd);
  const [reason, setReason] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setEnabled(policy.enabled);
    setBudget(policy.dailyBudgetMicroUsd);
  }, [policy]);

  const save = async () => {
    if (reason.trim().length < 3) {
      toast({
        title: "Reason required",
        description: "Enter at least 3 characters explaining this change.",
        variant: "destructive",
      });
      return;
    }
    try {
      setIsSaving(true);
      await updateAiSpendPolicy({
        scope: policy.scope,
        scopeKey: policy.scopeKey,
        enabled,
        dailyBudgetMicroUsd: budget,
        reason: reason.trim(),
      });
      setReason("");
      await onSaved();
      toast({ title: "AI spend policy updated" });
    } catch (error) {
      toast({
        title: "Policy update failed",
        description:
          error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle>
              {policy.scope === "PLATFORM" ? "Platform" : "Schedule generation"}
            </CardTitle>
            <CardDescription>
              {policy.scope}/{policy.scopeKey}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor={`enabled-${policy.scope}`}>Enabled</Label>
            <Switch
              id={`enabled-${policy.scope}`}
              checked={enabled}
              onCheckedChange={setEnabled}
            />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Limit", policy.budgetMicroUsd],
            ["Spent", policy.spentMicroUsd],
            ["Reserved", policy.reservedMicroUsd],
            ["Remaining", policy.remainingMicroUsd],
          ].map(([label, value]) => (
            <div key={label} className="bg-muted rounded-md p-3">
              <div className="text-muted-foreground text-xs">{label}</div>
              <div className="mt-1 text-sm font-semibold">
                {formatMicroUsd(value)}
              </div>
            </div>
          ))}
        </div>
        <div className="space-y-2">
          <Label htmlFor={`budget-${policy.scope}`}>
            Daily budget (micro-USD)
          </Label>
          <Input
            id={`budget-${policy.scope}`}
            inputMode="numeric"
            pattern="[0-9]*"
            value={budget}
            onChange={(event) => setBudget(event.currentTarget.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`reason-${policy.scope}`}>Reason</Label>
          <Textarea
            id={`reason-${policy.scope}`}
            value={reason}
            maxLength={500}
            placeholder="Required for the audit log"
            onChange={(event) => setReason(event.currentTarget.value)}
          />
        </div>
        <Button
          onClick={save}
          disabled={
            isSaving || !/^\d+$/.test(budget) || reason.trim().length < 3
          }
        >
          {isSaving ? "Saving..." : "Save policy"}
        </Button>
      </CardContent>
    </Card>
  );
}

export function AdminAiControlsPage({ user }: { user: AuthUser }) {
  const { data, isLoading, error, refetch } = useQuery(
    getAiSpendGuardDashboard,
  );

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="AI Controls" />
      <div className="space-y-6">
        {error && (
          <Card>
            <CardContent className="text-destructive p-6">
              {error.message || "Unable to load AI controls."}
            </CardContent>
          </Card>
        )}
        {isLoading && !data ? (
          <div className="text-muted-foreground py-12 text-center">
            Loading AI controls...
          </div>
        ) : (
          data && (
            <>
              <div className="grid gap-6 xl:grid-cols-2">
                {data.policies.map((policy) => (
                  <PolicyCard
                    key={`${policy.scope}:${policy.scopeKey}`}
                    policy={policy}
                    onSaved={refetch}
                  />
                ))}
              </div>

              <Card>
                <CardHeader>
                  <CardTitle>Recent AI calls</CardTitle>
                  <CardDescription>
                    Latest 50 calls. User references are truncated and request
                    content is not stored here.
                  </CardDescription>
                </CardHeader>
                <CardContent className="overflow-x-auto">
                  <table className="min-w-190 w-full text-left text-sm">
                    <thead className="text-muted-foreground border-b">
                      <tr>
                        <th className="p-3">Time</th>
                        <th className="p-3">User</th>
                        <th className="p-3">Operation</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Reserved</th>
                        <th className="p-3">Settled</th>
                        <th className="p-3">Tokens</th>
                        <th className="p-3">Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.calls.map((call) => (
                        <tr key={call.id} className="border-b last:border-0">
                          <td className="whitespace-nowrap p-3">
                            {new Date(call.createdAt).toLocaleString()}
                          </td>
                          <td className="p-3 font-mono">
                            {call.userReference}…
                          </td>
                          <td className="p-3">{call.operation}</td>
                          <td className="p-3 font-medium">{call.status}</td>
                          <td className="p-3">
                            {formatMicroUsd(call.reservedMicroUsd)}
                          </td>
                          <td className="p-3">
                            {call.settledMicroUsd
                              ? formatMicroUsd(call.settledMicroUsd)
                              : "—"}
                          </td>
                          <td className="p-3">
                            {call.inputTokens ?? "—"}/{call.outputTokens ?? "—"}
                          </td>
                          <td className="p-3">{call.errorCode ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Recent control audit</CardTitle>
                  <CardDescription>Latest 50 policy changes.</CardDescription>
                </CardHeader>
                <CardContent className="overflow-x-auto">
                  <table className="min-w-180 w-full text-left text-sm">
                    <thead className="text-muted-foreground border-b">
                      <tr>
                        <th className="p-3">Time</th>
                        <th className="p-3">Actor</th>
                        <th className="p-3">Policy</th>
                        <th className="p-3">Action</th>
                        <th className="p-3">Reason</th>
                        <th className="p-3">Before</th>
                        <th className="p-3">After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.audits.map((audit) => (
                        <tr
                          key={audit.id}
                          className="border-b align-top last:border-0"
                        >
                          <td className="whitespace-nowrap p-3">
                            {new Date(audit.createdAt).toLocaleString()}
                          </td>
                          <td className="p-3 font-mono">
                            {audit.actorUserId?.slice(0, 8) ?? "system"}
                          </td>
                          <td className="p-3">
                            {audit.scope}/{audit.scopeKey}
                          </td>
                          <td className="p-3">{audit.action}</td>
                          <td className="max-w-80 break-words p-3">
                            {audit.reason}
                          </td>
                          <td className="p-3 font-mono text-xs">
                            {JSON.stringify(audit.before)}
                          </td>
                          <td className="p-3 font-mono text-xs">
                            {JSON.stringify(audit.after)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            </>
          )
        )}
      </div>
    </DefaultLayout>
  );
}
