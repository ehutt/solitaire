const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

test("native and web configuration agree on app identity and device support", () => {
  const capacitor = JSON.parse(read("capacitor.config.json"));
  const project = read("ios/App/App.xcodeproj/project.pbxproj");
  const info = read("ios/App/App/Info.plist");

  assert.match(project, new RegExp(`PRODUCT_BUNDLE_IDENTIFIER = ${capacitor.appId.replaceAll(".", "\\.")};`, "g"));
  assert.match(info, new RegExp(`<key>CFBundleDisplayName</key>\\s*<string>${capacitor.appName}</string>`));
  assert.match(project, /TARGETED_DEVICE_FAMILY = "1,2";/);
  assert.match(info, /UISupportedInterfaceOrientations~ipad/);
  assert.match(info, /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
});

test("the app privacy declaration is bundled and declares no collection", () => {
  const project = read("ios/App/App.xcodeproj/project.pbxproj");
  const privacy = read("ios/App/App/PrivacyInfo.xcprivacy");

  assert.match(project, /PrivacyInfo\.xcprivacy in Resources/);
  assert.match(privacy, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  assert.match(privacy, /<key>NSPrivacyCollectedDataTypes<\/key>\s*<array>\s*<\/array>/);
  assert.match(privacy, /<key>NSPrivacyAccessedAPITypes<\/key>\s*<array>\s*<\/array>/);
});

test("the native wrapper adopts the required UIKit scene lifecycle", () => {
  const project = read("ios/App/App.xcodeproj/project.pbxproj");
  const info = read("ios/App/App/Info.plist");
  const sceneDelegate = read("ios/App/App/SceneDelegate.swift");

  assert.match(project, /SceneDelegate\.swift in Sources/);
  assert.match(info, /<key>UIApplicationSceneManifest<\/key>/);
  assert.match(info, /<key>UIApplicationSupportsMultipleScenes<\/key>\s*<false\/>/);
  assert.match(info, /<key>UISceneDelegateClassName<\/key>\s*<string>\$\(PRODUCT_MODULE_NAME\)\.SceneDelegate<\/string>/);
  assert.match(sceneDelegate, /class SceneDelegate: UIResponder, UIWindowSceneDelegate/);
  assert.match(sceneDelegate, /window = UIWindow\(windowScene: windowScene\)/);
  assert.match(sceneDelegate, /window\?\.rootViewController = MainViewController\(\)/);
  assert.match(sceneDelegate, /class MainViewController: CAPBridgeViewController/);
  assert.match(sceneDelegate, /window\?\.makeKeyAndVisible\(\)/);
  assert.match(sceneDelegate, /SceneDelegateProxy\.shared\.scene/);
  assert.match(read("ios/App/App/AppDelegate.swift"), /configurationForConnecting connectingSceneSession/);
});

test("the silent-mode player is registered, mixes with other apps, and finds its recording", () => {
  const plugin = read("ios/App/App/ShuffleSoundPlugin.swift");

  assert.match(read("ios/App/App.xcodeproj/project.pbxproj"), /ShuffleSoundPlugin\.swift in Sources \*\/,/);
  assert.match(read("ios/App/App/SceneDelegate.swift"), /registerPluginInstance\(ShuffleSoundPlugin\(\)\)/);
  assert.match(read("www/index.html"), /Plugins\?\.ShuffleSound;/);
  assert.match(plugin, /jsName = "ShuffleSound"/);
  assert.match(plugin, /setCategory\(\.playback, options: \.mixWithOthers\)/);
  assert.match(plugin, /"card-shuffle", withExtension: "mp3", subdirectory: "public\/assets\/audio"/);
  assert.ok(fs.existsSync(path.join(root, "www/assets/audio/card-shuffle.mp3")));
});

test("CI enforces Apple's current submission SDK and a reproducible Capacitor sync", () => {
  const workflow = read(".github/workflows/ios.yml");
  assert.match(workflow, /show-sdk-version[^]*-ge 26/);
  assert.ok(workflow.indexOf("npx cap sync ios") < workflow.indexOf("xcodebuild\n"));
  assert.match(workflow, /git diff --exit-code --[^\n]*ios\/App\/CapApp-SPM\/Package\.swift/);
});

test("fork pull requests run without trusted credentials or write permission", () => {
  const workflows = `${read(".github/workflows/ci.yml")}\n${read(".github/workflows/ios.yml")}`;
  assert.match(workflows, /permissions:\s*contents: read/g);
  assert.doesNotMatch(workflows, /pull_request_target|\bsecrets\./);
  assert.equal(read(".github/CODEOWNERS").trim(), "* @ehutt");
});

test("CI actions use the supported Node.js runtime", () => {
  const workflows = `${read(".github/workflows/ci.yml")}\n${read(".github/workflows/ios.yml")}`;
  assert.match(workflows, /actions\/checkout@v6/);
  assert.match(workflows, /actions\/setup-node@v6/);
  assert.doesNotMatch(workflows, /actions\/(?:checkout|setup-node)@v4/);
});

test("computed-style baselines run on the platform they were recorded on", () => {
  const workflow = read(".github/workflows/ci.yml");
  const playwright = read("playwright.config.mjs");
  assert.match(workflow, /name: Browser \(\$\{\{ matrix\.project \}\}, shard \$\{\{ matrix\.shard \}\}\/2\)[^]*?runs-on: macos-latest/);
  assert.match(workflow, /project: \[chromium, webkit\]/);
  assert.match(workflow, /shard: \[1, 2\]/);
  assert.match(workflow, /run: npm run test:layout:\$\{\{ matrix\.project \}\} -- --shard=\$\{\{ matrix\.shard \}\}\/2/);
  assert.doesNotMatch(workflow, /playwright install --with-deps/);
  assert.match(playwright, /workers: process\.env\.CI \? 1 : undefined/);
});
