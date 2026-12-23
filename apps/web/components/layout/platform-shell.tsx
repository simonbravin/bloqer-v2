import type { Session } from "next-auth";
import { SearchParamsToast } from "@/components/feedback/search-params-toast";
import { PlatformNavProvider } from "@/features/platform/platform-nav-context";
import { ShellLayout } from "./shell-layout";
import { PlatformHeader } from "./platform-header";
import { PlatformSidebar } from "./platform-sidebar";

export function PlatformShell({
  user,
  showAppLink,
  children,
}: {
  user: Session["user"];
  showAppLink: boolean;
  children: React.ReactNode;
}) {
  return (
    <PlatformNavProvider>
      <ShellLayout
        userId={user.id}
        sidebar={<PlatformSidebar />}
        header={<PlatformHeader user={user} showAppLink={showAppLink} />}
        showFieldNavigation={false}
      >
        <SearchParamsToast />
        {children}
      </ShellLayout>
    </PlatformNavProvider>
  );
}
