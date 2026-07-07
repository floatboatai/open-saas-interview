import { type AuthUser } from "wasp/auth";
import { Breadcrumb } from "../../layout/Breadcrumb";
import { DefaultLayout } from "../../layout/DefaultLayout";
import { AiUsageSummaryCards } from "./AiUsageSummaryCards";
import { AiUsageTable } from "./AiUsageTable";

export function AiUsageDashboardPage({ user }: { user: AuthUser }) {
  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="AI Usage" />
      <div className="flex flex-col gap-10">
        <AiUsageSummaryCards />
        <AiUsageTable />
      </div>
    </DefaultLayout>
  );
}
