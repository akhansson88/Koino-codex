import { BibleDatabaseBoundary } from "@/features/bible-database-provider";
import { BibleScanScreen } from "@/features/bible-scan/scan-screen";

export default function ScanBiblePageRoute() {
  return (
    <BibleDatabaseBoundary>
      <BibleScanScreen />
    </BibleDatabaseBoundary>
  );
}
