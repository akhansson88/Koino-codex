import { SettingsScreen } from "@/features/settings-screen";
import { MemberGate } from "@/ui/member-gate";

export default function CommunityRoute() {
  return <MemberGate titleKey="tabs.community"><SettingsScreen roomView="detail" /></MemberGate>;
}
