import { config } from "wasp/client";
import {
  createApiKey,
  getApiKeys,
  revokeApiKey,
  useQuery,
} from "wasp/client/operations";

import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Input } from "../client/components/ui/input";
import { toast } from "../client/hooks/use-toast";
import { formatDate, PageShell } from "./components";

// The gateway lives on the API origin (server), not the web origin.
const GATEWAY_BASE = `${config.apiUrl}/v1`;

export function ApiKeysPage() {
  const { data: keys, isLoading } = useQuery(getApiKeys);
  const [name, setName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  // The plaintext secret is returned exactly once; we hold it in state only
  // until the user dismisses the reveal box.
  const [freshSecret, setFreshSecret] = useState<string | null>(null);

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setIsCreating(true);
    try {
      const created = await createApiKey({ name: trimmed });
      setFreshSecret(created.secret);
      setName("");
      toast({ title: "API key created" });
    } catch (err) {
      toast({
        title: "Couldn't create key",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleRevoke = async (id: string, label: string) => {
    if (!window.confirm(`Revoke “${label}”? Calls using it will stop working.`))
      return;
    try {
      await revokeApiKey({ id });
      toast({ title: "API key revoked" });
    } catch (err) {
      toast({
        title: "Couldn't revoke key",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    }
  };

  return (
    <PageShell
      title="API Keys"
      subtitle="Issue keys for the OpenAI-compatible gateway. Point any OpenAI client at the base URL below and bill against your AI balance."
    >
      <div className="flex flex-col gap-8">
        {/* Create */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4" /> Create a key
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row">
              <Input
                placeholder="Key name, e.g. “prod server”"
                value={name}
                maxLength={60}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleCreate()}
              />
              <Button onClick={handleCreate} disabled={isCreating || !name.trim()}>
                {isCreating ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="mr-2 h-4 w-4" />
                )}
                Create
              </Button>
            </div>

            {freshSecret && (
              <SecretReveal
                secret={freshSecret}
                onDismiss={() => setFreshSecret(null)}
              />
            )}
          </CardContent>
        </Card>

        {/* Key list */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Your keys</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="text-muted-foreground flex items-center gap-2 py-10 text-sm">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading keys…
              </div>
            ) : !keys || keys.length === 0 ? (
              <div className="text-muted-foreground py-10 text-center text-sm">
                No API keys yet. Create one above.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-muted-foreground border-border border-b text-left">
                      <th className="pb-3 pr-4 font-medium">Name</th>
                      <th className="pb-3 pr-4 font-medium">Key</th>
                      <th className="pb-3 pr-4 font-medium">Created</th>
                      <th className="pb-3 pr-4 font-medium">Last used</th>
                      <th className="pb-3 pr-4 font-medium">Status</th>
                      <th className="pb-3 font-medium"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {keys.map((key) => (
                      <tr
                        key={key.id}
                        className="border-border/60 border-b last:border-0"
                      >
                        <td className="text-foreground py-3 pr-4 font-medium">
                          {key.name}
                        </td>
                        <td className="text-muted-foreground py-3 pr-4">
                          <code className="text-xs">
                            {key.prefix}-••••{key.last4}
                          </code>
                        </td>
                        <td className="text-muted-foreground py-3 pr-4">
                          {formatDate(key.createdAt)}
                        </td>
                        <td className="text-muted-foreground py-3 pr-4">
                          {key.lastUsedAt ? formatDate(key.lastUsedAt) : "—"}
                        </td>
                        <td className="py-3 pr-4">
                          {key.revoked ? (
                            <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs">
                              Revoked
                            </span>
                          ) : (
                            <span className="bg-success/10 text-success rounded-full px-2 py-0.5 text-xs">
                              Active
                            </span>
                          )}
                        </td>
                        <td className="py-3 text-right">
                          {!key.revoked && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleRevoke(key.id, key.name)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Usage help */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Using the gateway</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-muted-foreground text-sm">
              The gateway is OpenAI-compatible. Set your client's base URL to{" "}
              <code className="text-foreground">{GATEWAY_BASE}</code> and use your
              key as the API key. Requests are metered by token and billed to
              your AI balance.
            </p>
            <pre className="bg-muted/50 text-foreground overflow-x-auto rounded-lg p-4 text-xs leading-relaxed">
              {`curl ${GATEWAY_BASE}/chat/completions \\
  -H "Authorization: Bearer sk-blogcms-..." \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-4o-mini",
    "messages": [{"role": "user", "content": "Hello!"}],
    "stream": true
  }'`}
            </pre>
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}

function SecretReveal({
  secret,
  onDismiss,
}: {
  secret: string;
  onDismiss: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast({ title: "Copy failed — select and copy manually." });
    }
  };
  return (
    <div className="border-primary/30 bg-primary/5 space-y-2 rounded-lg border p-4">
      <p className="text-foreground flex items-center gap-2 text-sm font-medium">
        <ShieldAlert className="text-primary h-4 w-4" />
        Copy your key now — it won't be shown again.
      </p>
      <div className="flex items-center gap-2">
        <code className="bg-background text-foreground flex-1 overflow-x-auto rounded border px-3 py-2 text-xs">
          {secret}
        </code>
        <Button variant="outline" size="sm" onClick={copy}>
          {copied ? (
            <Check className="h-4 w-4" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
        </Button>
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          Done
        </Button>
      </div>
    </div>
  );
}
