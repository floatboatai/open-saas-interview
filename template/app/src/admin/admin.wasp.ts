import { page, query, route, type Spec } from "@wasp.sh/spec";

import { AiCallLogsPage } from "./dashboards/ai-call-logs/AiCallLogsPage" with { type: "ref" };
import { AiCallMonitorPage } from "./dashboards/ai-monitor/AiCallMonitorPage" with { type: "ref" };
import { AnalyticsDashboardPage } from "./dashboards/analytics/AnalyticsDashboardPage" with { type: "ref" };
import { MessagesPage } from "./dashboards/messages/MessagesPage" with { type: "ref" };
import { UsersDashboardPage } from "./dashboards/users/UsersDashboardPage" with { type: "ref" };
import { CalendarPage } from "./elements/calendar/CalendarPage" with { type: "ref" };
import { SettingsPage } from "./elements/settings/SettingsPage" with { type: "ref" };
import { ButtonsPage } from "./elements/ui-elements/ButtonsPage" with { type: "ref" };
import { getAiCallLogs, getAiCallStats } from "./operations" with { type: "ref" };

export const adminSpec: Spec = [
  query(getAiCallStats, { entities: ["AiCallLog", "User"] }),
  query(getAiCallLogs, { entities: ["AiCallLog", "User"] }),

  route(
    "AdminRoute",
    "/admin",
    page(AnalyticsDashboardPage, { authRequired: true }),
  ),
  route(
    "AdminUsersRoute",
    "/admin/users",
    page(UsersDashboardPage, { authRequired: true }),
  ),
  route(
    "AdminAiMonitorRoute",
    "/admin/ai-monitor",
    page(AiCallMonitorPage, { authRequired: true }),
  ),
  route(
    "AdminAiCallLogsRoute",
    "/admin/ai-call-logs",
    page(AiCallLogsPage, { authRequired: true }),
  ),
  route(
    "AdminSettingsRoute",
    "/admin/settings",
    page(SettingsPage, { authRequired: true }),
  ),
  route(
    "AdminCalendarRoute",
    "/admin/calendar",
    page(CalendarPage, { authRequired: true }),
  ),
  route(
    "AdminUIButtonsRoute",
    "/admin/ui/buttons",
    page(ButtonsPage, { authRequired: true }),
  ),
  route(
    "AdminMessagesRoute",
    "/admin/messages",
    page(MessagesPage, { authRequired: true }),
  ),
];
