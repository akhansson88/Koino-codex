import { Redirect, Stack } from "expo-router";

import { donationColors } from "@/features/donation/colors";
import { GivingFlowProvider } from "@/features/giving/ui/flow-context";
import { useKoinoFields } from "@/state/koino-store";
import { auth, developmentMode } from "@/state/store/firebase";

export default function GivingLayout() {
  const { authReady, currentUserId } = useKoinoFields(["authReady", "currentUserId"]);
  if (!developmentMode) return <Redirect href="/me" />;
  if (!authReady) return null;
  if (!currentUserId || auth.currentUser?.uid !== currentUserId) return <Redirect href="/me" />;

  return (
    <GivingFlowProvider key={currentUserId} userId={currentUserId}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: donationColors.warmCanvas } }} />
    </GivingFlowProvider>
  );
}
