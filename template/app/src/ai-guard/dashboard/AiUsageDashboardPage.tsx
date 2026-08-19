import { type AuthUser } from "wasp/auth";
import { Breadcrumb } from "../../layout/Breadcrumb";
import { DefaultLayout } from "../../layout/DefaultLayout";
import { AiUsageTable } from "./AiUsageTable";

export function AiUsageDashboardPage({ user }: { user: AuthUser }) {
  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="AI Usage Logs" />
      <AiUsageTable />
    </DefaultLayout>
  );
}
