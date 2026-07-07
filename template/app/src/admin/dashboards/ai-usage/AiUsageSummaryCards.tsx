import { Activity, Coins, ShieldAlert, Sparkles } from "lucide-react";
import { useQuery } from "wasp/client/operations";
import { getAiUsageSummary } from "wasp/client/operations";
import {
  Card,
  CardContent,
  CardHeader,
} from "../../../client/components/ui/card";
import { LoadingSpinner } from "../../layout/LoadingSpinner";

function formatCost(cents: number) {
  return `$${(cents / 100).toFixed(4)}`;
}

export function AiUsageSummaryCards() {
  const { data, isLoading } = useQuery(getAiUsageSummary);

  if (isLoading) {
    return <LoadingSpinner />;
  }

  if (!data) {
    return null;
  }

  const cards = [
    {
      label: "Total AI calls",
      value: data.totalCalls.toString(),
      icon: Activity,
    },
    {
      label: "Succeeded",
      value: data.succeededCalls.toString(),
      icon: Sparkles,
    },
    {
      label: "Rate limited",
      value: data.rateLimitedCalls.toString(),
      icon: ShieldAlert,
    },
    {
      label: "Estimated cost",
      value: formatCost(data.totalEstimatedCostCents),
      icon: Coins,
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
      {cards.map(({ label, value, icon: Icon }) => (
        <Card key={label}>
          <CardHeader>
            <div className="bg-muted flex h-11.5 w-11.5 items-center justify-center rounded-full">
              <Icon className="size-6" />
            </div>
          </CardHeader>
          <CardContent>
            <h4 className="text-foreground text-title-md font-bold">{value}</h4>
            <span className="text-muted-foreground text-sm font-medium">
              {label}
            </span>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
