import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { runProductionMonitor } from "../monitoring/monitor.mjs";
import { appRoot, repoRoot } from "./repo-paths.mjs";
const worker = "strategic-souls";
const origin = `https://${worker}.vishnukota20071005.workers.dev`;
const configFile = resolve(appRoot, "dist/server/wrangler.json");
const wranglerBin = resolve(appRoot, "node_modules/wrangler/bin/wrangler.js");
const databaseId = "1cda2b05-6b99-4d04-896f-b3542ad2ce7f";
const indiaApiHost = "stock.indianapi.in";
const shaPattern = /^[\da-f]{40}$/;
const versionPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
function verify(condition, reason) {
  if (!condition) throw new Error(reason);
}
function run(command, args, timeout = 60_000, cwd = repoRoot) {
  try {
    return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout, maxBuffer: 4_000_000 }).trim();
  } catch {
    throw new Error(`${command === process.execPath ? "Wrangler" : command} ${args[0] === wranglerBin ? args.slice(1, 3).join(" ") : args[0]} failed. Check the authorized release run.`);
  }
}
function wrangler(args, timeout) {
  return run(process.execPath, [wranglerBin, ...args, "--config", configFile], timeout, appRoot);
}
function checkArtifact(expectedSha) {
  verify(shaPattern.test(expectedSha), "A full tested Git commit SHA is required.");
  verify(run("git", ["rev-parse", "HEAD"]) === expectedSha, "Checkout differs from the intended Git commit.");
  verify(!run("git", ["status", "--porcelain"]), "Use a clean checkout for a release build.");
  verify(existsSync(configFile), "Build the Worker before checking the deployment artifact.");
  const config = JSON.parse(readFileSync(configFile, "utf8"));
  verify(config.name === worker, "Unexpected Worker target.");
  const db = config.d1_databases?.find((entry) => entry.binding === "DB");
  verify(db?.database_name === "ss" && db.database_id === databaseId, "Production D1 binding is missing or mismatched.");
  verify(config.version_metadata?.binding === "CF_VERSION_METADATA", "Worker version metadata is missing.");
  verify(
    config.vars?.INDIA_API_HOST === indiaApiHost &&
      config.vars.MARKET_DATA_MODE === "public_licensed" &&
      config.vars.ENABLE_PUBLIC_EXCHANGE_QUOTES === "true",
    "Required production configuration is missing.",
  );
  const server = dirname(configFile);
  verify(config.main && existsSync(resolve(server, config.main)), "Worker bundle is missing.");
  verify(config.assets?.directory && existsSync(resolve(server, config.assets.directory, "_next", "static")), "The generated static assets are missing.");
  const scripts = readdirSync(server, { recursive: true }).filter((file) => file.endsWith(".js"));
  verify(scripts.some((file) => readFileSync(resolve(server, file), "utf8").includes(expectedSha)), "Worker bundle lacks the exact Git SHA.");
}
function checkVersion(version) {
  verify(versionPattern.test(version), "Supply a Worker version UUID.");
  const row = JSON.parse(wrangler(["versions", "view", version, "--json"]));
  verify(row.id === version, "Unexpected Worker version returned by Cloudflare.");
  const bindings = row.resources?.bindings ?? [];
  const binding = (name, type) => bindings.find((item) => item.name === name && item.type === type);
  verify(binding("DB", "d1")?.database_id === databaseId, "Uploaded Worker has a mismatched production D1 binding.");
  verify(binding("INDIA_API_HOST", "plain_text")?.text === indiaApiHost, "Uploaded Worker is missing the Indian API host.");
  verify(binding("MARKET_DATA_MODE", "plain_text")?.text === "public_licensed", "Uploaded Worker must keep MARKET_DATA_MODE=public_licensed for equal public read-only access.");
  verify(binding("ENABLE_PUBLIC_EXCHANGE_QUOTES", "plain_text")?.text === "true", "Uploaded Worker must keep ENABLE_PUBLIC_EXCHANGE_QUOTES=true for equal public read-only access.");
  verify(binding("CF_VERSION_METADATA", "version_metadata"), "Uploaded Worker is missing version metadata.");
  for (const name of ["INDIA_API_KEY"]) {
    verify(binding(name, "secret_text"), `Uploaded Worker is missing the ${name} binding.`);
  }
  return { number: row.number, uploadedAtUtc: row.metadata?.created_on, tag: row.annotations?.["workers/tag"],
    bindings: bindings.map(({ name, type }) => ({ name, type })) };
}
function remoteMain() {
  const line = run("git", ["ls-remote", "origin", "refs/heads/main"]);
  return line.split(/\s+/)[0];
}
async function smoke(version, sha, override) {
  const headers = override ? { "Cloudflare-Workers-Version-Overrides": `${worker}="${version}"` } : {};
  const get = (path) => fetch(origin + path, { headers, redirect: "error", signal: AbortSignal.timeout(15_000) });
  let identity;
  for (let attempt = 1; attempt <= 4; attempt++) {
    const release = await get("/api/release");
    verify(release.ok && /no-store/i.test(release.headers.get("Cache-Control") ?? ""), "Live build identity endpoint is unavailable or cacheable.");
    identity = await release.json();
    if (identity.buildCommit === sha && identity.workerVersionId === version && identity.provenance === "IDENTIFIED") break;
    verify(attempt < 4, "The public hostname returned a different commit or Worker version after propagation checks.");
    await new Promise((done) => setTimeout(done, 2_000));
  }
  const [overview, home, universe, privWrite, uniPost] = await Promise.all([
    get("/api/market/overview?source=public-cache"),
    get("/"),
    get("/api/strategy/universe"),
    fetch(origin + "/api/x1/workspace", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}", redirect: "error", signal: AbortSignal.timeout(15_000) }),
    fetch(origin + "/api/strategy/universe", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}", redirect: "error", signal: AbortSignal.timeout(15_000) }),
  ]);
  verify(overview.ok && home.ok, "Overview or homepage smoke test failed.");
  verify(/\bpublic\b/i.test(overview.headers.get("Cache-Control") ?? ""), "Public overview did not emit public Cache-Control header.");
  const { cards } = await overview.json();
  verify(Array.isArray(cards) && cards.length === 8 && new Set(cards.map((card) => card.canonicalId)).size === 8,
    "Overview did not return eight distinct market cards.");
  verify(cards.every((card) => card.value === null || card.redistributable === true), "Guest saw a private market price.");
  verify(universe.ok, "Public Nifty 50 universe endpoint failed.");
  const uniJson = await universe.json();
  verify(uniJson.universe === "NIFTY_50" && uniJson.membership?.expectedCount === 50, "Universe endpoint did not report canonical NIFTY_50 (50).");
  verify(privWrite.status === 401, `Unauthenticated POST /api/x1/workspace returned ${privWrite.status} instead of 401.`);
  verify(uniPost.status === 405, `POST /api/strategy/universe returned ${uniPost.status} instead of 405 (owner mutation removed).`);
  const html = await home.text();
  const htmlAssets = [...html.matchAll(/(?:href|src|srcSet)="(\/[^"\s]+\.(?:js|css|woff2|png|jpe?g|webp|svg))"/gi)].map(match => match[1]);
  verify(htmlAssets.some(path => path.startsWith("/_next/static/")), "Homepage did not reference generated static assets.");
  const assets = [...new Set([...htmlAssets, "/data/strategic-atlas.webp", "/gvv-approved.jpg", "/icon-192.png"])];
  for (let start = 0; start < assets.length; start += 8) {
    await Promise.all(assets.slice(start, start + 8).map(async (path) => {
      const response = await get(path);
      const expected = path.endsWith(".js") ? /javascript/ : path.endsWith(".css") ? /text\/css/
        : path.endsWith(".woff2") ? /font\/woff2|application\/font-woff/ : /image\//;
      verify(response.ok && expected.test(response.headers.get("Content-Type") ?? ""), "A homepage asset is unavailable or returned an unexpected type.");
      await response.body?.cancel();
    }));
  }
  // Keep the health, entitlement and anonymous isolation checks identical to the scheduled monitor.
  const monitor = await runProductionMonitor({
    targetUrl: origin,
    fetchImpl: (url, init) => fetch(url, { ...init, headers: { ...init.headers, ...headers }, redirect: "error" }),
  });
  verify(monitor.ok, `Release monitoring failed: ${monitor.checks.filter((check) => !check.ok).map((check) => check.id).join(", ")}.`);
  verify(monitor.releaseMetadata?.buildCommit === sha && monitor.releaseMetadata?.workerVersionId === version,
    "Release monitoring returned a different commit or Worker version.");
  return { release: identity.release, marker: identity.revisionMarker, guestCards: cards.length,
    publicDataCards: cards.filter((card) => card.value !== null).length, assets: assets.length,
    monitoringChecks: monitor.summary.passed };
}
try {
  const [mode = "artifact", version] = process.argv.slice(2);
  const commit = process.env.WORKERS_CI_COMMIT_SHA ?? process.env.GITHUB_SHA ?? run("git", ["rev-parse", "HEAD"]);
  const buildId = process.env.WORKERS_CI_BUILD_UUID ?? null;
  if (mode === "artifact") {
    checkArtifact(commit);
    console.log(JSON.stringify({ phase: "artifact-verified", commit }));
  } else if (mode === "stage") {
    checkArtifact(commit);
    verify(process.env.WORKERS_CI_BRANCH ? process.env.WORKERS_CI_BRANCH === "main" : remoteMain() === commit,
      "Only the tested main commit may be staged by this command.");
    const upload = wrangler(["versions", "upload", "--keep-vars", "--tag", `main-${commit}`, "--message", "Production candidate pending traffic verification"], 240_000);
    const uploadedVersion = upload.match(/Worker Version ID:\s*([\da-f-]{36})/i)?.[1];
    verify(uploadedVersion, "Wrangler did not return an uploaded version UUID.");
    const inventory = checkVersion(uploadedVersion);
    console.log(JSON.stringify({ phase: "uploaded", commit, buildId, version: uploadedVersion, trafficPercent: 0, ...inventory }));
  } else if (mode === "candidate" || mode === "live") {
    verify(shaPattern.test(commit) && remoteMain() === commit, "The intended commit does not match the current remote main.");
    const inventory = checkVersion(version ?? "");
    verify(inventory.tag === `main-${commit}`, "This version was not staged as a production candidate for main.");
    const deployments = JSON.parse(wrangler(["deployments", "list", "--json"]));
    const latest = deployments.sort((a, b) => b.created_on.localeCompare(a.created_on))[0];
    const trafficPercent = latest?.versions?.find((row) => row.version_id === version)?.percentage;
    verify(trafficPercent === (mode === "live" ? 100 : 0), "The version is not assigned the expected traffic percentage.");
    const checks = await smoke(version, commit, mode === "candidate");
    console.log(JSON.stringify({ phase: mode === "live" ? "live-verified" : "candidate-verified", commit, buildId, version,
      deployment: latest.id, deployedAtUtc: latest.created_on, trafficPercent, ...inventory, ...checks }));
  } else {
    throw new Error("Use artifact, stage, candidate <version>, or live <version>.");
  }
} catch (error) {
  console.error(`Production release check failed. ${error.message}`);
  process.exitCode = 1;
}
