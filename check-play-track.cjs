const path = require("path");
const { GoogleAuth } = require(path.join(process.cwd(), "functions", "node_modules", "google-auth-library"));

(async () => {
  const auth = new GoogleAuth({
    keyFile: path.join(process.cwd(), ".eas-submit", "google-play-service-account.json"),
    scopes: ["https://www.googleapis.com/auth/androidpublisher"],
  });
  const client = await auth.getClient();
  const token = await client.getAccessToken();
  const headers = { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json" };
  const base = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.akhansson.koinomvp";
  const editResponse = await fetch(`${base}/edits`, { method: "POST", headers });
  if (!editResponse.ok) throw new Error(`edit failed: ${editResponse.status} ${await editResponse.text()}`);
  const edit = await editResponse.json();
  const trackResponse = await fetch(`${base}/edits/${edit.id}/tracks/internal`, { headers });
  if (!trackResponse.ok) throw new Error(`track failed: ${trackResponse.status} ${await trackResponse.text()}`);
  const track = await trackResponse.json();
  const releases = (track.releases ?? []).map((release) => ({
    name: release.name,
    status: release.status,
    versionCodes: release.versionCodes,
  }));
  console.log(JSON.stringify(releases, null, 2));
  await fetch(`${base}/edits/${edit.id}`, { method: "DELETE", headers });
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
