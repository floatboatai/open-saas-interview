import { useEffect } from "react";
import { useNavigate } from "react-router";
import { LoginForm, logout, useAuth } from "wasp/client/auth";
import { getCurrentCmsAuthor, recordCmsLoginLog, useQuery } from "wasp/client/operations";
import { routes } from "wasp/client/router";
import { Button } from "../../client/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../client/components/ui/card";

export function LoginPage() {
  const navigate = useNavigate();
  const { data: user, isLoading: isAuthLoading } = useAuth();
  const { data: profile, isLoading: isProfileLoading } = useQuery(
    getCurrentCmsAuthor,
    undefined,
    { enabled: !!user },
  );

  const isBlocked = !!user && !isProfileLoading && (!profile || profile.status === "disabled");

  useEffect(() => {
    if (isAuthLoading || isProfileLoading || !user) return;
    if (profile && profile.status === "normal") {
      void recordCmsLoginLog().finally(() => {
        navigate(routes.CmsDashboardRoute.to, { replace: true });
      });
    }
  }, [isAuthLoading, isProfileLoading, user, profile, navigate]);

  return (
    <div className="bg-background flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-center">Blog CMS 后台登录</CardTitle>
        </CardHeader>
        <CardContent>
          {isBlocked ? (
            <div className="space-y-4 text-center">
              <p className="text-destructive text-sm">
                {profile
                  ? "该账号已被停用，请联系管理员。"
                  : "该账号没有 CMS 后台访问权限。"}
              </p>
              <Button variant="outline" onClick={() => void logout()}>
                退出登录
              </Button>
            </div>
          ) : (
            <LoginForm />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
