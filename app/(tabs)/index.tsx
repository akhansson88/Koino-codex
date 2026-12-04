import { HomeScreen } from "@/features/home-screen";
import { InAppBrowserProvider } from "@/ui/in-app-browser";
import { MemberGate } from "@/ui/member-gate";

export default function HomeRoute() {
  return (
    <MemberGate titleKey="tabs.home">
      <InAppBrowserProvider>
        <HomeScreen />
      </InAppBrowserProvider>
    </MemberGate>
  );
}
