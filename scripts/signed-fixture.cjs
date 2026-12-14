const fs = require('node:fs/promises');
const { join } = require('node:path');
const { execFileSync: run } = require('node:child_process');

async function signedBundle(app, version, wrongName = false) {
  const helper = "ZMZAI Code Helper (Renderer)";
  for (const [dir, name] of [[app, "ZMZAI Code"], [join(app, "Contents/Frameworks/" + helper + ".app"), helper]]) {
    const contents = join(dir, "Contents");
    await fs.mkdir(join(contents, "MacOS"), { recursive: true });
    await fs.copyFile("/usr/bin/true", join(contents, "MacOS", name));
    const plist = {
      CFBundleExecutable: name, CFBundleDisplayName: name, CFBundleName: wrongName && dir === app ? "Other Name" : name, CFBundleIdentifier: "cloud.zmzai.code",
      CFBundleShortVersionString: version, CFBundlePackageType: "APPL",
    };
    const file = join(contents, "Info.plist");
    await fs.writeFile(file, JSON.stringify(plist));
    run("/usr/bin/plutil", ["-convert", "xml1", file]);
  }
  run("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", app]);
}

module.exports = { signedBundle };
